import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource, In } from 'typeorm';
import type { Subscription } from 'rxjs';
import { GreenhouseEntity } from '../db/entities/greenhouse.entity';
import { ControllerEntity } from '../controllers/entities/controller.entity';
import { SensorEntity } from './entities/sensor.entity';
import { IrrigationConfigurationEntity } from '../greenhouses/entities/irrigation-configuration.entity';
import { IrrigationExecutionEntity } from '../greenhouses/entities/irrigation-execution.entity';
import { GreenhouseAccessService } from '../greenhouses/greenhouse-access.service';
import { Role } from '../users/role.enum';
import { MonitoringService } from './monitoring/monitoring.service';
import { ManualIrrigationService } from './manual-irrigation.service';
import {
  ReadingFeedService,
  type SensorReadingEvent,
} from './reading-feed.service';
import type { AutomaticIrrigationDto } from './automatic-irrigation.controller';

const OPEN = ['Solicitado', 'EnEjecucion', 'Desconocido'] as const;

/** Configura y ejecuta riego por humedad; la decisión queda persistida antes de enviar una orden. */
@Injectable()
export class AutomaticIrrigationService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(AutomaticIrrigationService.name);
  private readonly interests = new Map<
    string,
    { sensorId: string; controllerId: string; cancel: () => void }
  >();
  private readonly busy = new Set<string>();
  private timer?: ReturnType<typeof setInterval>;
  private feedSubscription?: Subscription;
  private syncing = false;
  private closed = false;

  constructor(
    private readonly source: DataSource,
    private readonly access: GreenhouseAccessService,
    private readonly monitoring: MonitoringService,
    private readonly executions: ManualIrrigationService,
    private readonly feed: ReadingFeedService,
  ) {}

  /** Recupera los intereses de las configuraciones habilitadas sin reproducir lecturas antiguas. */
  async onApplicationBootstrap(): Promise<void> {
    this.feedSubscription = this.feed.readings$.subscribe((reading) => {
      void this.process(reading);
    });
    await this.sync();
    this.timer = setInterval(() => {
      void this.sync().catch(() =>
        this.logger.error('No se pudo sincronizar el monitoreo automático.'),
      );
    }, 10000);
    this.timer.unref();
  }

  /** Libera los intereses y no admite nuevas evaluaciones durante el cierre. */
  onModuleDestroy(): void {
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    this.feedSubscription?.unsubscribe();
    for (const interest of this.interests.values()) interest.cancel();
    this.interests.clear();
  }

  /** ADMIN y OPERATOR consultan la configuración única visible de esta primera versión. */
  async get(userId: string, greenhouseId: string) {
    await this.access.require(userId, greenhouseId);
    const greenhouse = await this.source
      .getRepository(GreenhouseEntity)
      .findOneBy({ id: greenhouseId });
    if (!greenhouse) throw new NotFoundException('Invernadero no encontrado.');
    const config = await this.source
      .getRepository(IrrigationConfigurationEntity)
      .findOne({ where: { greenhouseId }, order: { id: 'ASC' } });
    return {
      greenhouseId,
      operationMode: greenhouse.operationMode,
      configuration:
        config?.scheduleType === 'Humedad' ? this.view(config) : null,
    };
  }

  private view(config: IrrigationConfigurationEntity) {
    return {
      id: config.id,
      humidityThreshold: Number(config.humidityThreshold),
      durationMinutes: config.duration,
      enabled: config.active,
      armed: config.armed,
    };
  }

  /** Crea o edita el primer registro del invernadero, bajo bloqueo; no expone programación por horario/intervalo. */
  async configure(
    userId: string,
    greenhouseId: string,
    dto: AutomaticIrrigationDto,
  ) {
    await this.source.transaction(async (manager) => {
      const g = await manager.findOne(GreenhouseEntity, {
        where: { id: greenhouseId },
        lock: { mode: 'pessimistic_write' },
      });
      await this.access.require(userId, greenhouseId, [Role.ADMIN], manager);
      if (!g) throw new NotFoundException('Invernadero no encontrado.');
      const c = await manager.findOne(ControllerEntity, {
        where: { greenhouseId },
        lock: { mode: 'pessimistic_write' },
      });
      if (
        await manager.existsBy(IrrigationExecutionEntity, {
          greenhouseId,
          status: In([...OPEN]),
        })
      )
        throw new ConflictException(
          'Detén y confirma el riego abierto antes de editar la configuración.',
        );
      const configs = await manager.find(IrrigationConfigurationEntity, {
        where: { greenhouseId },
        order: { id: 'ASC' },
      });
      if (configs.slice(1).some((config) => config.active))
        throw new ConflictException(
          'Existe otra configuración histórica activa; debe revisarse antes de usar este bloque.',
        );
      const soil =
        c &&
        (await manager.findOneBy(SensorEntity, {
          controllerId: c.id,
          type: 'HumedadSuelo',
          unit: '%',
        }));
      if (dto.enabled && (g.status !== 'Activo' || !c?.active || !soil))
        throw new ConflictException(
          'Se requiere invernadero activo, controlador habilitado y sensor de suelo en %.',
        );
      const config =
        configs[0] ??
        manager.create(IrrigationConfigurationEntity, {
          greenhouseId,
          name: 'Riego por humedad',
          armed: true,
        });
      config.humidityThreshold = dto.humidityThreshold.toFixed(2);
      config.duration = dto.durationMinutes;
      config.active = dto.enabled;
      config.scheduleType = 'Humedad';
      config.interval = null;
      // Exige una muestra medida después de la edición; alternar enabled no rearma el disparador.
      config.lastReadingAt = new Date(
        Math.max(Date.now(), config.lastReadingAt?.getTime() ?? 0),
      );
      await manager.save(IrrigationConfigurationEntity, config);
      await manager.update(GreenhouseEntity, greenhouseId, {
        operationMode: dto.enabled ? 'Automatico' : 'Manual',
      });
    });
    try {
      await this.sync();
    } catch {
      this.logger.error(
        'Configuración guardada; la sincronización se reintentará en el siguiente barrido.',
      );
    }
    return this.get(userId, greenhouseId);
  }

  /** Ajusta intereses compartidos del monitoreo; no solicita encender la bomba. */
  async sync(): Promise<void> {
    if (this.syncing || this.closed) return;
    this.syncing = true;
    try {
      const rows = await this.source
        .getRepository(IrrigationConfigurationEntity)
        .createQueryBuilder('cfg')
        .innerJoin(GreenhouseEntity, 'g', 'g.id = cfg.greenhouseId')
        .innerJoin(ControllerEntity, 'c', 'c.greenhouseId = g.id')
        .innerJoin(SensorEntity, 's', 's.controllerId = c.id')
        .select('cfg.id', 'id')
        .addSelect('s.id', 'sensorId')
        .addSelect('c.id', 'controllerId')
        .where(
          "cfg.active = true AND cfg.scheduleType = 'Humedad' AND g.status = 'Activo' AND g.operationMode = 'Automatico' AND c.active = true AND s.type = 'HumedadSuelo' AND s.unit = '%'",
        )
        .orderBy('cfg.id', 'ASC')
        .limit(1000)
        .getRawMany<{ id: string; sensorId: string; controllerId: string }>();
      if (this.closed) return;
      const wanted = new Set(rows.map((row) => row.id));
      for (const [id, current] of this.interests)
        if (!wanted.has(id)) {
          current.cancel();
          this.interests.delete(id);
        }
      for (const row of rows) {
        const old = this.interests.get(row.id);
        if (
          old?.sensorId === row.sensorId &&
          old.controllerId === row.controllerId
        )
          continue;
        old?.cancel();
        const cancel = this.monitoring.subscribeReadings(
          row.sensorId,
          row.controllerId,
          (reading) => this.process(reading),
          2000,
        );
        this.interests.set(row.id, { ...row, cancel });
      }
    } finally {
      this.syncing = false;
    }
  }

  /** No acumula una cola de lecturas viejas si PostgreSQL o la red tardan en responder. */
  private async process(reading: SensorReadingEvent): Promise<void> {
    if (this.closed || this.busy.has(reading.controllerId)) return;
    this.busy.add(reading.controllerId);
    try {
      await this.evaluate(reading);
    } catch {
      this.logger.error(
        'No se pudo evaluar o enviar el riego automático; no se reintenta el encendido.',
      );
    } finally {
      this.busy.delete(reading.controllerId);
    }
  }

  /**
   * Evalúa una muestra autenticada: solo suelo %, fresca (60 s), ordenada y con hora sincronizada.
   * Persiste el rearme y la exclusión bajo los mismos bloqueos del riego manual.
   * @returns Solicitud creada, o undefined si no corresponde iniciar un ciclo.
   * @throws Error si falla la persistencia o un envío; una orden incierta nunca se reenvía automáticamente.
   */
  async evaluate(
    reading: SensorReadingEvent,
  ): Promise<IrrigationExecutionEntity | undefined> {
    // Aísla esta evaluación de modificaciones accidentales de otros consumidores internos.
    reading = { ...reading };
    const measured = reading.measuredAt ? Date.parse(reading.measuredAt) : NaN;
    if (
      reading.type !== 'HumedadSuelo' ||
      reading.unit !== '%' ||
      !Number.isFinite(reading.value) ||
      reading.value < 0 ||
      reading.value > 100 ||
      !Number.isFinite(measured) ||
      Date.now() - measured > 60000 ||
      measured - Date.now() > 5000
    )
      return;
    // No consume el rearme mientras el equipo carece de un canal de órdenes vigente.
    try {
      await this.monitoring.sendManualPump(reading.controllerId);
    } catch {
      return;
    }
    const row = await this.source.transaction(async (manager) => {
      const g = await manager.findOne(GreenhouseEntity, {
        where: { id: reading.greenhouseId },
        lock: { mode: 'pessimistic_write' },
      });
      const c = await manager.findOne(ControllerEntity, {
        where: { id: reading.controllerId, greenhouseId: reading.greenhouseId },
        lock: { mode: 'pessimistic_write' },
      });
      if (
        !g ||
        g.status !== 'Activo' ||
        g.operationMode !== 'Automatico' ||
        !c?.active ||
        Date.now() - measured > 60000
      )
        return;
      const config = await manager.findOne(IrrigationConfigurationEntity, {
        where: { greenhouseId: g.id },
        order: { id: 'ASC' },
        lock: { mode: 'pessimistic_write' },
      });
      if (
        !config?.active ||
        config.scheduleType !== 'Humedad' ||
        config.duration < 1 ||
        config.duration > 30 ||
        (config.lastReadingAt && config.lastReadingAt.getTime() >= measured)
      )
        return;
      const sensor = await manager.findOneBy(SensorEntity, {
        id: reading.sensorId,
        controllerId: c.id,
        type: 'HumedadSuelo',
        unit: '%',
      });
      if (!sensor) return;
      await manager.update(IrrigationConfigurationEntity, config.id, {
        lastReadingAt: new Date(measured),
      });
      if (
        await manager.existsBy(IrrigationExecutionEntity, {
          greenhouseId: g.id,
          status: In([...OPEN]),
        })
      )
        return;
      const recent = await manager
        .getRepository(IrrigationExecutionEntity)
        .createQueryBuilder('e')
        .where('e.greenhouseId = :id', { id: g.id })
        .andWhere(
          `e.endedAt IS NOT NULL AND (e.endedAt > (CAST(:sample AS timestamptz) AT TIME ZONE 'UTC') - interval '60 seconds' OR e.endedAt > timezone('UTC', clock_timestamp()) - interval '60 seconds')`,
          { sample: new Date(measured).toISOString() },
        )
        .getExists();
      if (recent) return;
      if (reading.value >= Number(config.humidityThreshold)) {
        if (!config.armed)
          await manager.update(IrrigationConfigurationEntity, config.id, {
            armed: true,
          });
        return;
      }
      if (!config.armed) return;
      const execution = await manager.save(
        IrrigationExecutionEntity,
        manager.create(IrrigationExecutionEntity, {
          greenhouseId: g.id,
          userId: null,
          configurationId: config.id,
          mode: 'Automatico',
          status: 'Solicitado',
          scheduledDuration: config.duration,
          requestId: randomUUID(),
        }),
      );
      await manager.update(IrrigationExecutionEntity, execution.id, {
        startedAt: () => "timezone('UTC', clock_timestamp())",
      });
      await manager.update(IrrigationConfigurationEntity, config.id, {
        armed: false,
      });
      return execution;
    });
    if (row) await this.executions.dispatchReserved(reading.controllerId, row);
    return row;
  }

  /** Reutiliza confirmaciones y parada del motor de ejecución con rol ADMIN. */
  async operation(
    userId: string,
    greenhouseId: string,
    executionId: string,
    stop: boolean,
  ) {
    await this.access.require(userId, greenhouseId, [Role.ADMIN]);
    const c = await this.source
      .getRepository(ControllerEntity)
      .findOneBy({ greenhouseId });
    if (!c) throw new NotFoundException('Controlador no encontrado.');
    return stop
      ? this.executions.stop(userId, c.id, executionId, 'Automatico')
      : this.executions.status(userId, c.id, executionId, 'Automatico');
  }
}
