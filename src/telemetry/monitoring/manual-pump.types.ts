/** Órdenes manuales correlacionadas; nunca se reenvía un inicio automáticamente. */
export interface ManualPumpCommand {
  type: 'irrigation.start' | 'irrigation.stop' | 'irrigation.finished.ack';
  requestId: string;
  durationMinutes?: number;
  expiresAt?: number;
  mode?: 'Manual' | 'Automatico';
}

/** Confirmación del firmware validada y vinculada a una conexión autenticada. */
export interface ManualPumpEvent {
  type: 'irrigation.ack' | 'irrigation.finished';
  requestId: string;
  action?: 'start' | 'stop';
  accepted?: boolean;
  reason?: 'finished' | 'cancelled';
}
