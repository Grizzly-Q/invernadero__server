import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { In } from 'typeorm';
import { ControllerCredentialsService } from '../controllers/controller-credentials.service';
import type { ControllerIdentity } from '../controllers/controller.types';
import { SensorEntity } from './entities/sensor.entity';
import { MeasurementEntity } from './entities/measurement.entity';
import type { ReceiveTelemetryDto } from './dto/receive-telemetry.dto';
import { validateSensorReading } from './validate-sensor-reading';
import { ReadingFeedService } from './reading-feed.service';

/** Lectura persistente recién insertada en Medicion mediante POST /telemetry. */
export interface PersistedReadingEvent {
  sensorId: string;
  controllerId: string;
  greenhouseId: string;
  type: SensorEntity['type'];
  unit: string;
  readingId: string;
  value: number;
  measuredAt: string | null;
  receivedAt: string;
}

/** Firma de un consumidor interno que reacciona a nuevas mediciones persistidas. */
export type PersistedReadingConsumer = (
  event: PersistedReadingEvent,
) => void | Promise<void>;

/** Recibe lecturas persistentes únicamente para sensores del equipo autenticado. */
@Injectable()
export class TelemetryService {
  // Consumidores internos (por ejemplo, evaluación de umbrales tras confirmar la transacción).
  private readonly readingConsumers = new Set<PersistedReadingConsumer>();

  constructor(
    private readonly credentials: ControllerCredentialsService,
    private readonly feed: ReadingFeedService,
  ) {}

  /**
   * Suscribe un consumidor interno a las lecturas nuevas confirmadas en PostgreSQL.
   * Excluye duplicados reintentados para no disparar evaluaciones repetidas.
   */
  subscribeReadings(consumer: PersistedReadingConsumer): () => void {
    this.readingConsumers.add(consumer);
    return () => {
      this.readingConsumers.delete(consumer);
    };
  }

  /**
   * Guarda un lote en una transacción y reconoce reintentos con contenido idéntico.
   * @param identity Identidad verificada por el guard, no enviada dentro del JSON.
   * @param dto Lecturas validadas; no admite hora de recepción proporcionada por el equipo.
   * @returns Cantidades insertadas y repetidas sin alterar recepciones previas.
   * @throws ForbiddenException para sensores ajenos; ConflictException si un identificador se reutiliza con otro contenido.
   */
  async receive(identity: ControllerIdentity, dto: ReceiveTelemetryDto) {
    const { summary, insertedEvents } = await this.credentials.withController(
      identity,
      async (controller, manager) => {
        const keys = dto.readings.map(
          ({ sensorId, readingId }) => `${sensorId}/${readingId}`,
        );
        if (new Set(keys).size !== keys.length)
          throw new BadRequestException(
            'El lote contiene identificadores de lectura repetidos para un sensor.',
          );
        const ids = [
          ...new Set(dto.readings.map((reading) => reading.sensorId)),
        ];
        const sensors = await manager.find(SensorEntity, {
          where: { id: In(ids), controllerId: controller.id },
        });
        if (sensors.length !== ids.length)
          throw new ForbiddenException(
            'Todos los sensores deben pertenecer al controlador autenticado.',
          );
        const byId = new Map(sensors.map((sensor) => [sensor.id, sensor]));
        const prepared = dto.readings.map((reading) => {
          const sensor = byId.get(reading.sensorId)!;
          const measuredAt = validateSensorReading(sensor, reading);
          return manager.create(MeasurementEntity, {
            sensorId: reading.sensorId,
            readingId: reading.readingId,
            measuredAt,
            value: reading.value.toFixed(2),
          });
        });
        const existing = await manager.find(MeasurementEntity, {
          where: prepared.map(({ sensorId, readingId }) => ({
            sensorId,
            readingId,
          })),
        });
        const previous = new Map(
          existing.map((reading) => [
            `${reading.sensorId}/${reading.readingId}`,
            reading,
          ]),
        );
        const pending: MeasurementEntity[] = [];
        for (const reading of prepared) {
          const stored = previous.get(
            `${reading.sensorId}/${reading.readingId}`,
          );
          if (!stored) {
            pending.push(reading);
            continue;
          }
          if (
            stored.value !== reading.value ||
            stored.measuredAt?.getTime() !== reading.measuredAt?.getTime()
          )
            throw new ConflictException(
              'Un identificador de lectura ya existe con otro valor u hora.',
            );
        }
        // El bloqueo del controlador serializa inserciones y evita carreras entre reintentos simultáneos.
        if (pending.length) await manager.insert(MeasurementEntity, pending);
        await manager.update(
          SensorEntity,
          { id: In(ids), controllerId: controller.id },
          { connectionStatus: 'Conectado' },
        );
        const receivedAt = new Date().toISOString();
        const insertedEvents: PersistedReadingEvent[] = pending.map((item) => {
          const sensor = byId.get(item.sensorId)!;
          return {
            sensorId: item.sensorId,
            controllerId: controller.id,
            greenhouseId: controller.greenhouseId,
            type: sensor.type,
            unit: sensor.unit,
            readingId: item.readingId,
            value: Number(item.value),
            measuredAt: item.measuredAt?.toISOString() ?? null,
            receivedAt,
          };
        });
        return {
          summary: {
            controllerId: controller.id,
            received: prepared.length,
            inserted: pending.length,
            duplicates: prepared.length - pending.length,
          },
          insertedEvents,
        };
      },
    );
    // Comparte con el riego automático únicamente las muestras nuevas del commit confirmado.
    for (const event of insertedEvents) this.feed.publish(event);
    // Notifica solo después de confirmar la transacción para nunca evaluar lecturas revertidas.
    if (insertedEvents.length && this.readingConsumers.size > 0) {
      for (const event of insertedEvents) {
        for (const consumer of this.readingConsumers) {
          void Promise.resolve()
            .then(() => consumer(event))
            .catch(() => undefined);
        }
      }
    }
    return summary;
  }
}
