import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AuthService } from '../../auth/auth.service';
import { ControllerCredentialsService } from '../../controllers/controller-credentials.service';
import type { ControllerIdentity } from '../../controllers/controller.types';
import { SensorEntity } from '../entities/sensor.entity';
import { isDatabaseId } from '../../db/database-id';
import { validateSensorReading } from '../validate-sensor-reading';
import { LiveSessionRegistry } from './live-session-registry';
import type { DeviceCommand } from './live-session-registry';
import { MonitoringAccessService } from './monitoring-access.service';
import {
  LiveReadingDto,
  MonitoringAckDto,
  SensorSubscriptionDto,
  StartMonitoringDto,
} from './monitoring.dto';
import { validateMessage } from './validate-message';
import { PumpTest, type PumpCommand } from './pump-test';
import { PumpAckDto } from './monitoring.dto';
import { ManualPumpAckDto, ManualPumpFinishedDto } from './monitoring.dto';
import type { ManualPumpCommand, ManualPumpEvent } from './manual-pump.types';

/** Canal de equipo identificado sin guardar su clave original. */
interface Device {
  connectionId: string;
  identity: ControllerIdentity;
  send: (command: DeviceCommand | PumpCommand | ManualPumpCommand) => boolean;
  close: () => void;
}

/** Canal de persona; el JWT se revalida antes de entregar cada lectura. */
interface Viewer {
  token: string;
  emit: (event: string, payload: unknown, volatile?: boolean) => void;
  close: () => void;
}

/** Canal de notificaciones en tiempo real; revalida la sesión antes de entregar alertas. */
interface NotificationViewer {
  token: string;
  emit: (event: string, payload: unknown) => void;
  close: () => void;
}

/** Lectura rápida validada proveniente del ESP32 por WebSocket (no persistida en Medicion). */
export interface LiveReadingEvent {
  sensorId: string;
  controllerId: string;
  greenhouseId: string;
  type: SensorEntity['type'];
  unit: string;
  requestId: string;
  sequence: number;
  readingId: string;
  value: number;
  measuredAt: string | null;
  receivedAt: string;
}

/** Firma de un consumidor interno que procesa lecturas rápidas no persistidas. */
export type LiveReadingConsumer = (
  event: LiveReadingEvent,
) => void | Promise<void>;

/** Alias compatible para consumidores existentes del flujo interno por sensor. */
export type InternalLiveReading = LiveReadingEvent;
interface InternalSubscription {
  sensorId: string;
  controllerId: string;
  intervalMs: number;
  callback: LiveReadingConsumer;
}

/** Coordina identidad, permisos y sesiones efímeras; el canal rápido no escribe Medicion. */
@Injectable()
export class MonitoringService {
  private readonly devices = new Map<string, Device>();
  private readonly viewers = new Map<string, Viewer>();
  // Registro de sockets suscritos al canal exclusivo de notificaciones (/notifications).
  private readonly notificationViewers = new Map<string, NotificationViewer>();
  // Suscriptores internos del servidor (ej. motor de notificaciones) que escuchan lecturas rápidas.
  private readonly readingConsumers = new Set<LiveReadingConsumer>();
  private readonly internalSubscriptions = new Map<
    string,
    InternalSubscription
  >();
  private sweeping = false;
  private readonly pump = new PumpTest();
  /** Receptor interno del módulo de riego; su registro no expone una ruta pública. */
  manualPumpEvents?: (
    controllerId: string,
    event: ManualPumpEvent,
  ) => Promise<void>;
  manualPumpDisconnected?: (controllerId: string) => Promise<void>;
  manualPumpConnected?: (controllerId: string, connectionId: string) => void;
  private readonly pendingDisconnects = new Map<string, Promise<void>>();

  /** Comprueba que la conexión sigue siendo la misma antes de una reconciliación. */
  isDeviceConnection(id: string, connectionId: string): boolean {
    return this.devices.get(id)?.connectionId === connectionId;
  }

  /** Verifica la conexión vigente y envía una orden manual una sola vez. */
  async sendManualPump(
    id: string,
    command?: ManualPumpCommand,
    connectionId?: string,
  ): Promise<void> {
    const device = this.devices.get(id);
    if (!device || (connectionId && device.connectionId !== connectionId))
      throw new ServiceUnavailableException('El ESP32 no está conectado.');
    await this.credentials.verifyIdentity(device.identity);
    if (this.devices.get(id) !== device)
      throw new ServiceUnavailableException('La conexión cambió.');
    if (command && !device.send(command))
      throw new ServiceUnavailableException(
        'No se confirmó el envío; estado físico desconocido.',
      );
  }

  /** Revalida la credencial vigente antes de enviar una prueba o apagado al canal conectado. */
  async pumpCommand(id: string, stop: boolean) {
    const device = this.devices.get(id);
    if (!device)
      throw new ServiceUnavailableException('El ESP32 no está conectado.');
    await this.credentials.verifyIdentity(device.identity);
    if (this.devices.get(id) !== device)
      throw new ServiceUnavailableException(
        'La conexión cambió; vuelva a consultar el equipo.',
      );
    return this.pump.request(id, stop, device.send);
  }
  readonly sessions = new LiveSessionRegistry(
    (id, command) => this.devices.get(id)?.send(command) ?? false,
    (id, state) => this.viewers.get(id)?.emit('monitoring.state', state),
  );

  constructor(
    private readonly auth: AuthService,
    private readonly credentials: ControllerCredentialsService,
    private readonly access: MonitoringAccessService,
  ) {}

  /**
   * Suscribe un consumidor interno a las lecturas rápidas no persistidas que llegan
   * por el canal en vivo, sin escribir registros en la tabla Medicion.
   * Es el punto de entrada que usa el motor de notificaciones (NotificationsService)
   * para evaluar en tiempo real los límites de cada sensor y difundir alertas al
   * frontend por el canal /notifications, es decir, datos reales y no simulados.
   * @param consumer Función que recibe cada lectura rápida validada.
   * @returns Función para cancelar la suscripción cuando el módulo se detenga.
   */
  subscribeReadings(consumer: LiveReadingConsumer): () => void;
  /** Además de escuchar, mantiene el monitoreo del sensor mientras exista este interés. */
  subscribeReadings(
    sensorId: string,
    controllerId: string,
    callback: LiveReadingConsumer,
    intervalMs?: number,
  ): () => void;
  subscribeReadings(
    first: string | LiveReadingConsumer,
    controllerId?: string,
    callback?: LiveReadingConsumer,
    intervalMs = 1000,
  ): () => void {
    if (typeof first === 'function') {
      this.readingConsumers.add(first);
      return () => {
        this.readingConsumers.delete(first);
      };
    }
    const sensorId = first;
    if (
      !isDatabaseId(sensorId) ||
      !isDatabaseId(controllerId) ||
      typeof callback !== 'function' ||
      !Number.isInteger(intervalMs) ||
      intervalMs < 1000 ||
      intervalMs > 10000
    )
      throw new BadRequestException('Suscripción interna inválida.');
    if (this.internalSubscriptions.size >= 1000)
      throw new ServiceUnavailableException(
        'Límite de suscripciones internas.',
      );
    const id = `internal:${randomUUID()}`;
    const subscription = { sensorId, controllerId, callback, intervalMs };
    this.internalSubscriptions.set(id, subscription);
    this.restoreInternalSubscription(id, subscription);
    return () => {
      this.internalSubscriptions.delete(id);
      this.sessions.unsubscribe(id, sensorId);
    };
  }

  /** Restablece el interés al reconectar el equipo o al terminar un flujo anterior. */
  private restoreInternalSubscription(
    id: string,
    subscription: InternalSubscription,
  ): void {
    if (
      !this.devices.has(subscription.controllerId) ||
      this.sessions.watching(id, subscription.sensorId)
    )
      return;
    try {
      this.sessions.subscribe(
        id,
        subscription.sensorId,
        subscription.controllerId,
        subscription.intervalMs,
      );
    } catch {
      /* Se intenta nuevamente en el barrido si hay capacidad. */
    }
  }

  /** Registra una conexión autenticada; una reconexión sustituye a la anterior sin revivir suscripciones. */
  async addDevice(
    identity: ControllerIdentity,
    send: Device['send'],
    close: Device['close'],
  ): Promise<string> {
    await this.credentials.verifyIdentity(identity);
    if (!this.devices.has(identity.id) && this.devices.size >= 128)
      throw new ServiceUnavailableException(
        'Límite de controladores conectados.',
      );
    const previous = this.devices.get(identity.id);
    if (previous) {
      this.removeDevice(identity.id, previous.connectionId);
      previous.close();
    }
    await this.pendingDisconnects.get(identity.id);
    const connectionId = randomUUID();
    this.devices.set(identity.id, { connectionId, identity, send, close });
    for (const [id, subscription] of this.internalSubscriptions)
      if (subscription.controllerId === identity.id)
        this.restoreInternalSubscription(id, subscription);
    return connectionId;
  }

  /** Ignora cierres tardíos de una conexión anterior del mismo equipo. */
  removeDevice(controllerId: string, connectionId: string): void {
    if (this.devices.get(controllerId)?.connectionId !== connectionId) return;
    this.sessions.removeDevice(controllerId);
    this.pump.disconnect(controllerId);
    this.devices.delete(controllerId);
    const previous =
      this.pendingDisconnects.get(controllerId) ?? Promise.resolve();
    const pending = previous
      .then(() => this.manualPumpDisconnected?.(controllerId))
      .catch(() => {
        new Logger(MonitoringService.name).error(
          'No se pudo persistir la incertidumbre del riego al desconectar.',
        );
      });
    this.pendingDisconnects.set(controllerId, pending);
    void pending.finally(() => {
      if (this.pendingDisconnects.get(controllerId) === pending)
        this.pendingDisconnects.delete(controllerId);
    });
  }

  /** Añade una conexión de React o Android después de validar su sesión humana. */
  async addViewer(
    id: string,
    token: string,
    emit: Viewer['emit'],
    close: Viewer['close'],
  ): Promise<void> {
    await this.auth.authenticate(token);
    if (this.viewers.size >= 256)
      throw new ServiceUnavailableException(
        'Límite de espectadores conectados.',
      );
    this.viewers.set(id, { token, emit, close });
  }

  /** Libera todas las concesiones de la aplicación cuya conexión se cerró. */
  removeViewer(id: string): void {
    this.sessions.removeViewer(id);
    this.viewers.delete(id);
  }

  /**
   * Registra una conexión de usuario en el canal de notificaciones (/notifications)
   * después de verificar que su JWT y sesión siguen vigentes.
   */
  async addNotificationViewer(
    id: string,
    token: string,
    emit: NotificationViewer['emit'],
    close: NotificationViewer['close'],
  ): Promise<void> {
    await this.auth.authenticate(token);
    if (this.notificationViewers.size >= 256)
      throw new ServiceUnavailableException(
        'Límite de suscriptores de notificaciones conectados.',
      );
    this.notificationViewers.set(id, { token, emit, close });
  }

  /** Elimina un cliente desconectado del canal de notificaciones en tiempo real. */
  removeNotificationViewer(id: string): void {
    this.notificationViewers.delete(id);
  }

  /**
   * Difunde un evento de notificación únicamente a los clientes conectados cuya sesión
   * siga siendo válida y tengan pertenencia autorizada en el invernadero afectado.
   */
  async emitNotification(
    event: string,
    payload: unknown,
    authorize: (userId: string) => Promise<boolean>,
  ): Promise<void> {
    if (!this.notificationViewers.size) return;
    await Promise.all(
      [...this.notificationViewers].map(async ([id, viewer]) => {
        try {
          const { user } = await this.auth.authenticate(viewer.token);
          const allowed = await authorize(user.id);
          // Revalida sesión y vigencia de la conexión tras consultar PostgreSQL.
          const current = await this.auth.authenticate(viewer.token);
          if (current.user.id !== user.id)
            throw new UnauthorizedException('La identidad del usuario cambió.');
          if (allowed && this.notificationViewers.get(id) === viewer)
            viewer.emit(event, payload);
        } catch {
          this.disconnectNotificationViewer(id);
        }
      }),
    );
  }

  /** Autoriza y solicita un sensor; responde starting hasta recibir confirmación de la placa. */
  async start(viewerId: string, payload: unknown) {
    const dto = validateMessage(StartMonitoringDto, payload);
    const sensor = await this.authorize(viewerId, dto.sensorId);
    const device = this.devices.get(sensor.controllerId);
    if (!sensor.controller.active || !device)
      throw new ServiceUnavailableException(
        'El ESP32 no está conectado o está desactivado.',
      );
    await this.credentials.verifyIdentity(device.identity);
    if (
      !this.viewers.has(viewerId) ||
      this.devices.get(sensor.controllerId) !== device
    )
      throw new ServiceUnavailableException(
        'La conexión cambió; vuelva a iniciar el monitoreo.',
      );
    return this.sessions.subscribe(
      viewerId,
      dto.sensorId,
      sensor.controllerId,
      dto.intervalMs ?? 1000,
    );
  }

  /** Renueva únicamente una concesión aún vigente; El cliente debe llamarlo cada 20 segundos. */
  async renew(viewerId: string, payload: unknown) {
    const dto = validateMessage(SensorSubscriptionDto, payload);
    await this.authorize(viewerId, dto.sensorId);
    try {
      return this.sessions.renew(viewerId, dto.sensorId);
    } catch {
      throw new BadRequestException(
        'La suscripción venció; vuelva a iniciarla.',
      );
    }
  }

  /** Detener es idempotente y nunca modifica suscripciones de otras conexiones. */
  stop(
    viewerId: string,
    payload: unknown,
  ): { sensorId: string; state: 'stopped' } {
    const dto = validateMessage(SensorSubscriptionDto, payload);
    this.sessions.unsubscribe(viewerId, dto.sensorId);
    return { sensorId: dto.sensorId, state: 'stopped' };
  }

  /** Procesa mensajes pequeños y ordenados del equipo, con credencial y propiedad verificadas. */
  async deviceMessage(
    controllerId: string,
    connectionId: string,
    payload: unknown,
  ): Promise<void> {
    const device = this.devices.get(controllerId);
    if (!device || device.connectionId !== connectionId)
      throw new UnauthorizedException('Conexión de equipo no vigente.');
    await this.credentials.verifyIdentity(device.identity);
    if (!payload || typeof payload !== 'object' || Array.isArray(payload))
      throw new BadRequestException('Mensaje inválido.');
    const kind = (payload as { type?: unknown }).type;
    if (kind === 'irrigation.ack' || kind === 'irrigation.finished') {
      if (this.devices.get(controllerId) !== device)
        throw new UnauthorizedException(
          'La conexión cambió durante la validación.',
        );
      const event =
        kind === 'irrigation.ack'
          ? validateMessage(ManualPumpAckDto, payload)
          : validateMessage(ManualPumpFinishedDto, payload);
      if (!this.manualPumpEvents)
        throw new ServiceUnavailableException(
          'El registro de riego no está disponible.',
        );
      await this.manualPumpEvents(controllerId, event);
      // Solo confirma la recepción del fin después de persistirlo en PostgreSQL.
      if (
        kind === 'irrigation.finished' &&
        this.devices.get(controllerId) === device
      )
        device.send({
          type: 'irrigation.finished.ack',
          requestId: event.requestId,
        });
      return;
    }
    if ((payload as { type?: unknown }).type === 'pump.ack') {
      const ack = validateMessage(PumpAckDto, payload);
      this.pump.acknowledge(
        controllerId,
        ack.requestId,
        ack.accepted,
        ack.state,
      );
      return;
    }
    if ((payload as { type?: unknown }).type === 'monitoring.ack') {
      const ack = validateMessage(MonitoringAckDto, payload);
      this.sessions.acknowledge(
        controllerId,
        ack.sensorId,
        ack.requestId,
        ack.accepted,
        ack.intervalMs,
      );
      return;
    }
    const dto = validateMessage(LiveReadingDto, payload);
    const event = await this.credentials.withController(
      device.identity,
      async (controller, manager) => {
        const sensor = await manager.findOneBy(SensorEntity, {
          id: dto.sensorId,
          controllerId: controller.id,
        });
        if (!sensor)
          throw new BadRequestException(
            'El sensor no pertenece al controlador.',
          );
        const measuredAt = validateSensorReading(sensor, dto);
        return {
          sensorId: sensor.id,
          controllerId,
          greenhouseId: controller.greenhouseId,
          type: sensor.type,
          unit: sensor.unit,
          requestId: dto.requestId,
          sequence: dto.sequence,
          readingId: dto.readingId,
          value: dto.value,
          measuredAt: measuredAt?.toISOString() ?? null,
          receivedAt: new Date().toISOString(),
        };
      },
    );
    const viewers = this.sessions.accept(
      controllerId,
      dto.sensorId,
      dto.requestId,
      dto.sequence,
    );
    // DESPACHO A SUSCRIPTORES INTERNOS (motor de notificaciones): se envía la lectura
    // validada siempre que exista al menos un suscriptor suscrito, aunque nadie esté
    // mirando ese sensor en vivo. Si se condicionara a tener espectadores conectados,
    // una alerta de umbral solo se generaría mientras alguien mira la pantalla, y el
    // frontend dejaría de recibir notificaciones en cuanto cierra el monitoreo.
    // El proceso es asíncrono: no se espera su ejecución ni se persiste esta muestra
    // en la tabla Medicion (ese trabajo corresponde a TelemetryService).
    if (this.readingConsumers.size > 0) {
      for (const consumer of this.readingConsumers) {
        void Promise.resolve()
          .then(() => consumer(event))
          .catch(() => undefined);
      }
    }
    await Promise.all(
      viewers.map(async (viewerId) => {
        const internal = this.internalSubscriptions.get(viewerId);
        if (internal) {
          if (
            internal.controllerId !== controllerId ||
            internal.sensorId !== dto.sensorId ||
            !this.sessions.watching(viewerId, dto.sensorId)
          )
            return;
          void Promise.resolve()
            .then(() => internal.callback(event))
            .catch(() => {
              // El fallo de un consumidor no interrumpe las demás entregas.
            });
          return;
        }
        try {
          await this.authorize(viewerId, dto.sensorId);
          if (this.sessions.watching(viewerId, dto.sensorId))
            this.viewers.get(viewerId)?.emit('monitoring.reading', event, true);
        } catch {
          this.disconnectViewer(viewerId);
        }
      }),
    );
  }

  /** Revalida conexiones silenciosas y vence concesiones; no acumula tareas si PostgreSQL tarda. */
  async sweep(): Promise<void> {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      await Promise.all(
        [...this.devices].map(async ([id, device]) => {
          try {
            await this.credentials.verifyIdentity(device.identity);
          } catch {
            this.removeDevice(id, device.connectionId);
            device.close();
          }
        }),
      );
      await Promise.all(
        [...this.viewers].map(async ([id, viewer]) => {
          try {
            await this.auth.authenticate(viewer.token);
            for (const sensorId of this.sessions.sensors(id))
              await this.authorize(id, sensorId);
          } catch {
            this.disconnectViewer(id);
          }
        }),
      );
      // Revalida las sesiones activas en el canal de notificaciones para cortar accesos revocados.
      await Promise.all(
        [...this.notificationViewers].map(async ([id, viewer]) => {
          try {
            await this.auth.authenticate(viewer.token);
          } catch {
            this.disconnectNotificationViewer(id);
          }
        }),
      );
      for (const [id, subscription] of this.internalSubscriptions) {
        try {
          this.sessions.renew(id, subscription.sensorId);
        } catch {
          this.restoreInternalSubscription(id, subscription);
        }
      }
      this.sessions.tick();
    } finally {
      this.sweeping = false;
    }
  }

  /** Detiene órdenes y libera conexiones al apagar la aplicación. */
  close(): void {
    this.internalSubscriptions.clear();
    this.sessions.close();
    this.readingConsumers.clear();
    for (const [id] of [...this.viewers]) this.disconnectViewer(id);
    for (const [id] of [...this.notificationViewers])
      this.disconnectNotificationViewer(id);
    for (const [id, device] of [...this.devices]) {
      this.devices.delete(id);
      device.close();
    }
  }

  /** Revalida JWT y pertenencia persistente; comprueba que la conexión sigue vigente tras consultar. */
  private async authorize(
    viewerId: string,
    sensorId: string,
  ): Promise<SensorEntity> {
    const viewer = this.viewers.get(viewerId);
    if (!viewer)
      throw new UnauthorizedException('Conexión de usuario no vigente.');
    const { user } = await this.auth.authenticate(viewer.token);
    const sensor = await this.access.sensor(user, sensorId);
    // Una consulta PostgreSQL puede terminar después de logout o de un cambio de rol.
    const current = await this.auth.authenticate(viewer.token);
    if (current.user.id !== user.id)
      throw new UnauthorizedException('La identidad del usuario cambió.');
    if (this.viewers.get(viewerId) !== viewer)
      throw new UnauthorizedException('La conexión se cerró.');
    return sensor;
  }

  private disconnectViewer(id: string): void {
    const viewer = this.viewers.get(id);
    this.removeViewer(id);
    viewer?.close();
  }

  /** Cierra y retira una conexión de notificaciones que perdió vigencia o autorización. */
  private disconnectNotificationViewer(id: string): void {
    const viewer = this.notificationViewers.get(id);
    this.removeNotificationViewer(id);
    viewer?.close();
  }
}
