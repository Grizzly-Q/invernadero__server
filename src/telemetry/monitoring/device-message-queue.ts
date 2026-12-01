/** Separa las lecturas reemplazables de las confirmaciones que deben conservar su orden. */
export class DeviceMessageQueue {
  private readings = Promise.resolve();
  private control = Promise.resolve();
  private readingCount = 0;
  private controlCount = 0;

  /** Encola el mensaje; descarta lecturas saturadas y rechaza exceso de control. */
  enqueue(
    reading: boolean,
    process: () => Promise<void>,
    onError: () => void,
  ): 'queued' | 'dropped' | 'overflow' {
    if (reading) {
      if (this.readingCount >= 8) return 'dropped';
      this.readingCount++;
      this.readings = this.readings
        .then(process)
        .catch(onError)
        .finally(() => this.readingCount--);
    } else {
      if (this.controlCount >= 8) return 'overflow';
      this.controlCount++;
      this.control = this.control
        .then(process)
        .catch(onError)
        .finally(() => this.controlCount--);
    }
    return 'queued';
  }
}
