import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { DataSource, In } from 'typeorm';
import { GreenhouseEntity } from '../db/entities/greenhouse.entity';
import { GreenhouseAccessService } from '../greenhouses/greenhouse-access.service';
import { SensorEntity } from '../telemetry/entities/sensor.entity';
import {
  MonitoringService,
  type LiveReadingEvent,
} from '../telemetry/monitoring/monitoring.service';
import {
  TelemetryService,
  type PersistedReadingEvent,
} from '../telemetry/telemetry.service';
import { Role } from '../users/role.enum';
import { UserEntity } from '../users/entities/user.entity';
import {
  NotificationEntity,
  type NotificationStatus,
} from './entities/notification.entity';
import { SensorLimitEntity } from './entities/sensor-limit.entity';
import type {
  NotificationListQueryDto,
  UpsertSensorLimitDto,
} from './notifications.dto';

/** Clasificación de umbral superado usada en tipoNotificacion. */
export type NotificationBreachType = 'BajoLimiteMinimo' | 'SobreLimiteMaximo';

/** Representación pública de una notificación enriquecida con sensor e invernadero. */
export interface NotificationView {
  id: string;
  sensorId: string;
  sensorType: SensorEntity['type'];
  sensorUnit: string;
  controllerId: string;
  greenhouseId: string;
  greenhouseName: string;
  type: string;
  detectedValue: number;
  minLimit: number | null;
  maxLimit: number | null;
  status: NotificationStatus;
  generatedAt: string;
  attendedAt: string | null;
  attendedBy: { id: string; name: string } | null;
  resolvedAt: string | null;
  resolvedBy: { id: string; name: string } | null;
}

/** Configuración de límites de alerta asociada a un sensor concreto. */
export interface SensorLimitView {
  sensorId: string;
  controllerId: string;
  type: SensorEntity['type'];
  unit: string;
  minLimit: number | null;
  maxLimit: number | null;
  enabled: boolean;
}

/** Fila cruda proyectada desde PostgreSQL para construir NotificationView sin perder precisión bigint/numeric. */
interface NotificationRow {
  id: string;
  sensorId: string;
  sensorType: SensorEntity['type'];
  sensorUnit: string;
  controllerId: string;
  greenhouseId: string;
  greenhouseName: string;
  type: string;
  detectedValue: string;
  minLimit: string | null;
  maxLimit: string | null;
  status: NotificationStatus;
  generatedAt: Date;
  attendedAt: Date | null;
  attendedById: string | null;
  attendedByName: string | null;
  resolvedAt: Date | null;
  resolvedById: string | null;
  resolvedByName: string | null;
}

/**
 * Evalúa lecturas rápidas y persistentes frente a LimiteSensor, persiste alertas
 * en Notificacion evitando duplicados activos y las difunde en tiempo real.
 */
@Injectable()
export class NotificationsService implements OnModuleInit, OnModuleDestroy {
  private unsubscribeLive?: () => void;
  private unsubscribeTelemetry?: () => void;

  constructor(
    private readonly source: DataSource,
    private readonly access: GreenhouseAccessService,
    private readonly monitoring: MonitoringService,
    private readonly telemetry: TelemetryService,
  ) {}

  /**
   * Al iniciar el módulo, suscribe consumidores internos tanto al canal rápido no
   * persistido (MonitoringService) como a las lecturas persistentes (TelemetryService).
   * Este es el puente que convierte una lectura real del ESP32 en una notificación:
   * el backend deja de depender de datos simulados del frontend y responde con lo
   * que efectivamente mide cada sensor.
   */
  onModuleInit(): void {
    // SUSCRIPTOR AL CANAL RÁPIDO: MonitoringService.subscribeReadings() entrega aquí
    // cada lectura en vivo validada que entra por el WebSocket del ESP32 (sin persistir
    // en Medicion). Es la vía que permite generar alertas mientras el usuario mira
    // el monitoreo en tiempo real.
    this.unsubscribeLive = this.monitoring.subscribeReadings((reading) =>
      this.dispatchEvaluation(reading),
    );
    // SUSCRIPTOR AL CANAL PERSISTENTE: TelemetryService.subscribeReadings() entrega
    // aquí las lecturas ya confirmadas en PostgreSQL (POST /telemetry). Al evaluar
    // ambos caminos con la misma función, una alerta no se pierde aunque el equipo
    // envíe por HTTP en lugar del WebSocket en vivo.
    this.unsubscribeTelemetry = this.telemetry.subscribeReadings((reading) =>
      this.dispatchEvaluation(reading),
    );
  }

  /**
   * Dispara la evaluación de una lectura sin retrasar ni romper al emisor
   * (WebSocket del ESP32 o POST /telemetry).
   * Devuelve `void` para cumplir la firma `(...)=> void | Promise<void>` que exige
   * el tipo de consumidor interno (`LiveReadingConsumer` / `PersistedReadingConsumer`),
   * y captura cualquier fallo: si PostgreSQL falla al abrir la alerta, se descarta
   * ese intento y la siguiente lectura del mismo sensor vuelve a intentarlo, sin
   * tumbar la conexión en vivo ni la respuesta HTTP.
   */
  private dispatchEvaluation(
    reading: Pick<
      LiveReadingEvent | PersistedReadingEvent,
      'sensorId' | 'greenhouseId' | 'value'
    >,
  ): void {
    void this.evaluateReading(reading).catch(() => undefined);
  }

  /** Libera las suscripciones internas cuando NestJS apaga la aplicación. */
  onModuleDestroy(): void {
    // Corta ambas suscripciones para que ningún evento posterior invoque
    // evaluateReading() con el DataSource ya cerrado.
    this.unsubscribeLive?.();
    this.unsubscribeTelemetry?.();
  }

  /**
   * Evalúa si una lectura (rápida en vivo o persistente) vulnera los límites del sensor.
   * Serializa por fila de LimiteSensor para evitar alertas duplicadas simultáneas.
   */
  async evaluateReading(
    reading: Pick<
      LiveReadingEvent | PersistedReadingEvent,
      'sensorId' | 'greenhouseId' | 'value'
    >,
  ): Promise<NotificationView | null> {
    // Lectura rápida previa sin transacción para no abrir bloqueos si el sensor está en rango.
    const initialLimit = await this.source
      .getRepository(SensorLimitEntity)
      .findOneBy({ sensorId: reading.sensorId });
    if (!initialLimit) return null;
    if (!this.determineBreach(reading.value, initialLimit)) return null;

    const createdId = await this.source.transaction(async (manager) => {
      // Bloqueo pesimista sobre el límite del sensor para serializar lecturas rápidas y HTTP concurrentes.
      const limit = await manager.findOne(SensorLimitEntity, {
        where: { sensorId: reading.sensorId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!limit) return null;
      const breach = this.determineBreach(reading.value, limit);
      if (!breach) return null;

      // Evita inundar la tabla Notificacion mientras exista una alerta abierta del mismo tipo.
      const activeExists = await manager.exists(NotificationEntity, {
        where: {
          sensorId: reading.sensorId,
          type: breach,
          status: In(['Pendiente', 'Atendida']),
        },
      });
      if (activeExists) return null;

      const created = manager.create(NotificationEntity, {
        sensorId: reading.sensorId,
        type: breach,
        detectedValue: reading.value.toFixed(2),
        status: 'Pendiente',
      });
      const saved = await manager.save(NotificationEntity, created);
      return saved.id;
    });

    if (!createdId) return null;
    const view = await this.findViewById(createdId);
    if (!view) return null;

    // Notifica en tiempo real por Socket.IO únicamente a miembros autorizados del invernadero.
    await this.monitoring.emitNotification(
      'notification.created',
      view,
      (userId) => this.hasGreenhouseAccess(userId, view.greenhouseId),
    );
    return view;
  }

  /** Lista notificaciones de los invernaderos donde el usuario es miembro, con totales por estado. */
  async list(userId: string, query: NotificationListQueryDto) {
    if (query.greenhouseId)
      await this.access.require(userId, query.greenhouseId);

    const schema = this.access.schema();
    const params: unknown[] = [userId];
    const conditions: string[] = ['u."uuid_Usuario" = $1'];

    if (query.greenhouseId) {
      params.push(query.greenhouseId);
      conditions.push(`g."idInvernadero_Invernadero" = $${params.length}`);
    }
    // Guarda la condición base (usuario + invernadero opcional) para calcular el resumen global.
    const summaryWhere = conditions.join(' AND ');

    const listParams = [...params];
    const listConditions = [...conditions];
    if (query.status) {
      listParams.push(query.status);
      listConditions.push(`n."estado_Notificacion" = $${listParams.length}`);
    }
    if (query.beforeId) {
      listParams.push(query.beforeId);
      listConditions.push(`n."idNotificacion" < $${listParams.length}::bigint`);
    }

    const rows = await this.source.query<NotificationRow[]>(
      `${this.selectNotificationSql(schema)}
      JOIN ${schema}."UsuarioInvernadero" m ON m."idInvernadero_UsuarioInvernadero" = g."idInvernadero_Invernadero"
      JOIN ${schema}."Usuario" u ON u."idUsuario_Usuario" = m."idUsuario_UsuarioInvernadero"
      WHERE ${listConditions.join(' AND ')}
      ORDER BY n."idNotificacion" DESC
      LIMIT 50`,
      listParams,
    );

    const countsRows = await this.source.query<
      Array<{ pending: string; attended: string; resolved: string }>
    >(
      `SELECT
        COUNT(*) FILTER (WHERE n."estado_Notificacion" = 'Pendiente')::text AS pending,
        COUNT(*) FILTER (WHERE n."estado_Notificacion" = 'Atendida')::text AS attended,
        COUNT(*) FILTER (WHERE n."estado_Notificacion" = 'Resuelta')::text AS resolved
      FROM ${schema}."Notificacion" n
      JOIN ${schema}."Sensor" s ON s."idSensor_Sensor" = n."idSensor_Notificacion"
      JOIN ${schema}."Controlador" c ON c."idControlador_Controlador" = s."idControlador_Sensor"
      JOIN ${schema}."Invernadero" g ON g."idInvernadero_Invernadero" = c."idInvernadero_Controlador"
      JOIN ${schema}."UsuarioInvernadero" m ON m."idInvernadero_UsuarioInvernadero" = g."idInvernadero_Invernadero"
      JOIN ${schema}."Usuario" u ON u."idUsuario_Usuario" = m."idUsuario_UsuarioInvernadero"
      WHERE ${summaryWhere}`,
      params,
    );

    const items = rows.map((row) => this.toView(row));
    const counts = countsRows[0] ?? {
      pending: '0',
      attended: '0',
      resolved: '0',
    };
    return {
      items,
      nextBeforeId: items.length === 50 ? items[49].id : null,
      summary: {
        pending: Number(counts.pending),
        attended: Number(counts.attended),
        resolved: Number(counts.resolved),
      },
    };
  }

  /** Devuelve el detalle completo de una notificación si el usuario pertenece a su invernadero. */
  async get(userId: string, id: string): Promise<NotificationView> {
    const view = await this.findViewById(id);
    if (!view) throw new NotFoundException('Notificación no encontrada.');
    await this.access.require(userId, view.greenhouseId);
    return view;
  }

  /**
   * Marca una notificación Pendiente como Atendida registrando usuario y fecha en PostgreSQL.
   * Cumple CK_Notificacion_Transicion y CK_Notificacion_Fechas usando el reloj de PostgreSQL.
   */
  async attend(userId: string, id: string): Promise<NotificationView> {
    const schema = this.access.schema();
    await this.source.transaction(async (manager) => {
      const user = await manager.findOneBy(UserEntity, { id: userId });
      if (!user) throw new NotFoundException('Cuenta no encontrada.');

      const notification = await manager.findOne(NotificationEntity, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!notification)
        throw new NotFoundException('Notificación no encontrada.');

      const sensor = await manager.findOne(SensorEntity, {
        where: { id: notification.sensorId },
        relations: { controller: true },
      });
      if (!sensor)
        throw new NotFoundException('Sensor asociado no encontrado.');

      await this.access.require(
        userId,
        sensor.controller.greenhouseId,
        [Role.ADMIN, Role.OPERATOR],
        manager,
      );

      if (notification.status !== 'Pendiente')
        throw new ConflictException(
          'Solo se pueden atender notificaciones pendientes.',
        );

      // LOCALTIMESTAMP conserva exactamente la misma zona y reloj que DEFAULT CURRENT_TIMESTAMP.
      await manager.query(
        `UPDATE ${schema}."Notificacion"
        SET "estado_Notificacion" = 'Atendida',
            "idUsuarioAtencion" = $2,
            "fechaHoraAtencion" = GREATEST(LOCALTIMESTAMP, "fechaHoraGeneracion")
        WHERE "idNotificacion" = $1`,
        [id, user.databaseId],
      );
    });

    const updated = await this.findViewById(id);
    if (!updated) throw new NotFoundException('Notificación no encontrada.');
    await this.monitoring.emitNotification(
      'notification.updated',
      updated,
      (memberId) => this.hasGreenhouseAccess(memberId, updated.greenhouseId),
    );
    return updated;
  }

  /**
   * Marca una notificación Pendiente o Atendida como Resuelta registrando usuario y fecha.
   * Cumple CK_Notificacion_Resolucion y CK_Notificacion_Fechas en PostgreSQL.
   */
  async resolve(userId: string, id: string): Promise<NotificationView> {
    const schema = this.access.schema();
    await this.source.transaction(async (manager) => {
      const user = await manager.findOneBy(UserEntity, { id: userId });
      if (!user) throw new NotFoundException('Cuenta no encontrada.');

      const notification = await manager.findOne(NotificationEntity, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!notification)
        throw new NotFoundException('Notificación no encontrada.');

      const sensor = await manager.findOne(SensorEntity, {
        where: { id: notification.sensorId },
        relations: { controller: true },
      });
      if (!sensor)
        throw new NotFoundException('Sensor asociado no encontrado.');

      await this.access.require(
        userId,
        sensor.controller.greenhouseId,
        [Role.ADMIN, Role.OPERATOR],
        manager,
      );

      if (notification.status === 'Resuelta')
        throw new ConflictException('La notificación ya fue resuelta.');

      await manager.query(
        `UPDATE ${schema}."Notificacion"
        SET "estado_Notificacion" = 'Resuelta',
            "idUsuarioResolucion" = $2,
            "fechaHoraResolucion" = GREATEST(LOCALTIMESTAMP, COALESCE("fechaHoraAtencion", "fechaHoraGeneracion"))
        WHERE "idNotificacion" = $1`,
        [id, user.databaseId],
      );
    });

    const updated = await this.findViewById(id);
    if (!updated) throw new NotFoundException('Notificación no encontrada.');
    await this.monitoring.emitNotification(
      'notification.updated',
      updated,
      (memberId) => this.hasGreenhouseAccess(memberId, updated.greenhouseId),
    );
    return updated;
  }

  /** Lista los sensores del invernadero junto con sus límites configurados (ADMIN u OPERATOR). */
  async listLimits(userId: string, greenhouseId: string) {
    await this.access.require(userId, greenhouseId);
    const greenhouse = await this.source
      .getRepository(GreenhouseEntity)
      .findOneBy({ id: greenhouseId });
    if (!greenhouse) throw new NotFoundException('Invernadero no encontrado.');

    const schema = this.access.schema();
    const rows = await this.source.query<
      Array<{
        sensorId: string;
        controllerId: string;
        type: SensorEntity['type'];
        unit: string;
        minLimit: string | null;
        maxLimit: string | null;
      }>
    >(
      `SELECT
        s."idSensor_Sensor"::text AS "sensorId",
        s."idControlador_Sensor"::text AS "controllerId",
        s."tipoSensor" AS type,
        s."unidadMedida" AS unit,
        l."limiteMinimo"::text AS "minLimit",
        l."limiteMaximo"::text AS "maxLimit"
      FROM ${schema}."Sensor" s
      JOIN ${schema}."Controlador" c ON c."idControlador_Controlador" = s."idControlador_Sensor"
      LEFT JOIN ${schema}."LimiteSensor" l ON l."idSensor_LimiteSensor" = s."idSensor_Sensor"
      WHERE c."idInvernadero_Controlador" = $1
      ORDER BY s."idSensor_Sensor" ASC`,
      [greenhouseId],
    );

    const items: SensorLimitView[] = rows.map((row) => ({
      sensorId: row.sensorId,
      controllerId: row.controllerId,
      type: row.type,
      unit: row.unit,
      minLimit: row.minLimit !== null ? Number(row.minLimit) : null,
      maxLimit: row.maxLimit !== null ? Number(row.maxLimit) : null,
      enabled: row.minLimit !== null || row.maxLimit !== null,
    }));
    return { greenhouseId, items };
  }

  /**
   * Crea o actualiza el límite mínimo y/o máximo de un sensor (solo ADMIN del invernadero).
   * Valida reglas físicas del sensor y las restricciones CK_LimiteSensor_Alguno / Orden.
   */
  async upsertLimit(
    userId: string,
    sensorId: string,
    dto: UpsertSensorLimitDto,
  ): Promise<SensorLimitView> {
    const minLimit = dto.minLimit ?? null;
    const maxLimit = dto.maxLimit ?? null;
    if (minLimit === null && maxLimit === null)
      throw new BadRequestException(
        'Debes indicar al menos un límite mínimo o máximo.',
      );
    if (minLimit !== null && maxLimit !== null && minLimit > maxLimit)
      throw new BadRequestException(
        'El límite mínimo no puede ser mayor que el límite máximo.',
      );

    const schema = this.access.schema();
    return this.source.transaction(async (manager) => {
      const sensor = await manager.findOne(SensorEntity, {
        where: { id: sensorId },
        relations: { controller: true },
      });
      if (!sensor) throw new NotFoundException('Sensor no encontrado.');

      await this.access.require(
        userId,
        sensor.controller.greenhouseId,
        [Role.ADMIN],
        manager,
      );

      this.validatePhysicalBounds(sensor, minLimit, maxLimit);

      await manager.query(
        `INSERT INTO ${schema}."LimiteSensor" ("idSensor_LimiteSensor", "limiteMinimo", "limiteMaximo")
        VALUES ($1, $2, $3)
        ON CONFLICT ("idSensor_LimiteSensor")
        DO UPDATE SET "limiteMinimo" = EXCLUDED."limiteMinimo", "limiteMaximo" = EXCLUDED."limiteMaximo"`,
        [
          sensorId,
          minLimit !== null ? minLimit.toFixed(2) : null,
          maxLimit !== null ? maxLimit.toFixed(2) : null,
        ],
      );

      return {
        sensorId: sensor.id,
        controllerId: sensor.controllerId,
        type: sensor.type,
        unit: sensor.unit,
        minLimit,
        maxLimit,
        enabled: true,
      };
    });
  }

  /** Elimina la configuración de alertas de un sensor (solo ADMIN del invernadero). */
  async removeLimit(userId: string, sensorId: string): Promise<void> {
    await this.source.transaction(async (manager) => {
      const sensor = await manager.findOne(SensorEntity, {
        where: { id: sensorId },
        relations: { controller: true },
      });
      if (!sensor) throw new NotFoundException('Sensor no encontrado.');

      await this.access.require(
        userId,
        sensor.controller.greenhouseId,
        [Role.ADMIN],
        manager,
      );

      await manager.delete(SensorLimitEntity, { sensorId });
    });
  }

  /** Determina qué umbral fue vulnerado por una lectura numérica; null si está dentro del rango. */
  private determineBreach(
    value: number,
    limit: SensorLimitEntity,
  ): NotificationBreachType | null {
    if (limit.minLimit !== null && value < Number(limit.minLimit))
      return 'BajoLimiteMinimo';
    if (limit.maxLimit !== null && value > Number(limit.maxLimit))
      return 'SobreLimiteMaximo';
    return null;
  }

  /** Valida que los límites respeten los rangos físicos permitidos para el tipo de sensor. */
  private validatePhysicalBounds(
    sensor: SensorEntity,
    minLimit: number | null,
    maxLimit: number | null,
  ): void {
    const isPercentage =
      sensor.type.startsWith('Humedad') || sensor.unit === '%';
    for (const bound of [minLimit, maxLimit]) {
      if (bound === null) continue;
      if (isPercentage && (bound < 0 || bound > 100))
        throw new BadRequestException(
          'Los límites para humedad o porcentaje deben estar entre 0 y 100.',
        );
      if (sensor.type !== 'Temperatura' && bound < 0)
        throw new BadRequestException(
          'Este tipo de sensor no admite límites negativos.',
        );
    }
  }

  /** Verifica pertenencia al invernadero sin lanzar excepciones hacia el emisor de sockets. */
  private async hasGreenhouseAccess(
    userId: string,
    greenhouseId: string,
  ): Promise<boolean> {
    try {
      await this.access.require(userId, greenhouseId);
      return true;
    } catch {
      return false;
    }
  }

  private async findViewById(id: string): Promise<NotificationView | null> {
    const schema = this.access.schema();
    const rows = await this.source.query<NotificationRow[]>(
      `${this.selectNotificationSql(schema)}
      WHERE n."idNotificacion" = $1`,
      [id],
    );
    return rows[0] ? this.toView(rows[0]) : null;
  }

  private selectNotificationSql(schema: string): string {
    return `SELECT
      n."idNotificacion"::text AS id,
      n."idSensor_Notificacion"::text AS "sensorId",
      s."tipoSensor" AS "sensorType",
      s."unidadMedida" AS "sensorUnit",
      c."idControlador_Controlador"::text AS "controllerId",
      g."idInvernadero_Invernadero"::text AS "greenhouseId",
      g."nombre_Invernadero" AS "greenhouseName",
      n."tipoNotificacion" AS type,
      n."valorDetectado"::text AS "detectedValue",
      l."limiteMinimo"::text AS "minLimit",
      l."limiteMaximo"::text AS "maxLimit",
      n."estado_Notificacion" AS status,
      (n."fechaHoraGeneracion" AT TIME ZONE current_setting('TIMEZONE')) AS "generatedAt",
      (n."fechaHoraAtencion" AT TIME ZONE current_setting('TIMEZONE')) AS "attendedAt",
      ua."uuid_Usuario"::text AS "attendedById",
      ua."nombreUsuario" AS "attendedByName",
      (n."fechaHoraResolucion" AT TIME ZONE current_setting('TIMEZONE')) AS "resolvedAt",
      ur."uuid_Usuario"::text AS "resolvedById",
      ur."nombreUsuario" AS "resolvedByName"
    FROM ${schema}."Notificacion" n
    JOIN ${schema}."Sensor" s ON s."idSensor_Sensor" = n."idSensor_Notificacion"
    JOIN ${schema}."Controlador" c ON c."idControlador_Controlador" = s."idControlador_Sensor"
    JOIN ${schema}."Invernadero" g ON g."idInvernadero_Invernadero" = c."idInvernadero_Controlador"
    LEFT JOIN ${schema}."LimiteSensor" l ON l."idSensor_LimiteSensor" = s."idSensor_Sensor"
    LEFT JOIN ${schema}."Usuario" ua ON ua."idUsuario_Usuario" = n."idUsuarioAtencion"
    LEFT JOIN ${schema}."Usuario" ur ON ur."idUsuario_Usuario" = n."idUsuarioResolucion"`;
  }

  private toView(row: NotificationRow): NotificationView {
    return {
      id: row.id,
      sensorId: row.sensorId,
      sensorType: row.sensorType,
      sensorUnit: row.sensorUnit,
      controllerId: row.controllerId,
      greenhouseId: row.greenhouseId,
      greenhouseName: row.greenhouseName,
      type: row.type,
      detectedValue: Number(row.detectedValue),
      minLimit: row.minLimit !== null ? Number(row.minLimit) : null,
      maxLimit: row.maxLimit !== null ? Number(row.maxLimit) : null,
      status: row.status,
      generatedAt: new Date(row.generatedAt).toISOString(),
      attendedAt: row.attendedAt
        ? new Date(row.attendedAt).toISOString()
        : null,
      attendedBy:
        row.attendedById && row.attendedByName
          ? { id: row.attendedById, name: row.attendedByName }
          : null,
      resolvedAt: row.resolvedAt
        ? new Date(row.resolvedAt).toISOString()
        : null,
      resolvedBy:
        row.resolvedById && row.resolvedByName
          ? { id: row.resolvedById, name: row.resolvedByName }
          : null,
    };
  }
}
