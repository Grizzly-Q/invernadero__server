import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Subject } from 'rxjs';
import type { SensorEntity } from './entities/sensor.entity';

/** Medición autenticada y validada, con contexto resuelto por el servidor. */
export interface SensorReadingEvent {
  greenhouseId: string;
  controllerId: string;
  sensorId: string;
  type: SensorEntity['type'];
  unit: string;
  value: number;
  readingId: string;
  measuredAt: string | null;
}

/** Distribuye solo lecturas HTTP nuevas después de confirmar su transacción; no conserva ni reproduce muestras. */
@Injectable()
export class ReadingFeedService implements OnModuleDestroy {
  private readonly events = new Subject<SensorReadingEvent>();
  readonly readings$ = this.events.asObservable();

  /** Publicación interna; el emisor debe verificar equipo, sensor, valor y commit antes de llamar. */
  publish(reading: SensorReadingEvent): void {
    this.events.next(reading);
  }

  /** Libera los suscriptores al detener el servidor. */
  onModuleDestroy(): void {
    this.events.complete();
  }
}
