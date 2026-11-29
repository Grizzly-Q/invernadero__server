import {
  ConflictException,
  GatewayTimeoutException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';

/** Orden de prueba sin reintentos; vence antes de poder activar una salida atrasada. */
export interface PumpCommand {
  type: 'pump.test' | 'pump.stop';
  requestId: string;
  durationSeconds: number;
  expiresAt: number;
}

/** Correlaciona la respuesta del equipo; nunca presenta una orden enviada como ejecución confirmada. */
export class PumpTest {
  private readonly pending = new Map<
    string,
    {
      requestId: string;
      state: 'on' | 'off';
      resolve: (result: {
        requestId: string;
        state: string;
        durationSeconds: number;
      }) => void;
      reject: (error: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private readonly cooldown = new Map<string, number>();

  /** Solicita tres segundos de activación o un apagado; responde 504 si no llega confirmación en cinco segundos. */
  request(id: string, stop: boolean, send: (command: PumpCommand) => boolean) {
    if (stop) this.disconnect(id);
    if (
      this.pending.has(id) ||
      (!stop && (this.cooldown.get(id) ?? 0) > Date.now())
    )
      throw new ConflictException(
        'Hay una orden pendiente o una prueba reciente; espere antes de repetir.',
      );
    const requestId = randomUUID();
    const durationSeconds = stop ? 0 : 3;
    return new Promise<{
      requestId: string;
      state: string;
      durationSeconds: number;
    }>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(
          new GatewayTimeoutException(
            'El ESP32 no confirmó la orden. El estado físico es desconocido; no reintente automáticamente.',
          ),
        );
      }, 5000);
      this.pending.set(id, {
        requestId,
        state: stop ? 'off' : 'on',
        resolve,
        reject,
        timer,
      });
      this.cooldown.set(id, Date.now() + 15000);
      if (
        !send({
          type: stop ? 'pump.stop' : 'pump.test',
          requestId,
          durationSeconds,
          expiresAt: Date.now() + 4000,
        })
      ) {
        this.disconnect(id);
      }
    });
  }

  /** Acepta únicamente confirmaciones de la orden pendiente y del mismo controlador autenticado. */
  acknowledge(
    id: string,
    requestId: string,
    accepted: boolean,
    state: string,
  ): void {
    const pending = this.pending.get(id);
    if (!pending || pending.requestId !== requestId) return;
    clearTimeout(pending.timer);
    this.pending.delete(id);
    if (!accepted || state !== pending.state) {
      pending.reject(
        new ConflictException(
          'El ESP32 rechazó la orden: revise la configuración de la bomba y su estado.',
        ),
      );
      return;
    }
    pending.resolve({
      requestId,
      state,
      durationSeconds: state === 'on' ? 3 : 0,
    });
  }

  /** Interrumpe la espera al perder el canal, sin asumir que una desconexión prueba el apagado físico. */
  disconnect(id: string): void {
    const pending = this.pending.get(id);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pending.delete(id);
    pending.reject(
      new ServiceUnavailableException(
        'ESP32 desconectado; estado físico desconocido.',
      ),
    );
  }
}
