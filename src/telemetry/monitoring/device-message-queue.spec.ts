import { DeviceMessageQueue } from './device-message-queue';

describe('Colas de mensajes del controlador', () => {
  it('procesa confirmaciones en orden aunque una lectura esté esperando', async () => {
    const queue = new DeviceMessageQueue();
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    const events: string[] = [];
    const failed = jest.fn();
    queue.enqueue(
      true,
      async () => {
        await waiting;
        events.push('lectura');
      },
      failed,
    );
    queue.enqueue(
      false,
      async () => {
        events.push('inicio');
      },
      failed,
    );
    queue.enqueue(
      false,
      async () => {
        events.push('parada');
      },
      failed,
    );
    await new Promise((resolve) => setImmediate(resolve));
    expect(events).toEqual(['inicio', 'parada']);
    release();
    await new Promise((resolve) => setImmediate(resolve));
    expect(events).toEqual(['inicio', 'parada', 'lectura']);
    expect(failed).not.toHaveBeenCalled();
  });

  it('descarta lecturas excedentes sin descartar confirmaciones ni desbordar control', async () => {
    const queue = new DeviceMessageQueue();
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    const process = async () => {
      await waiting;
    };
    const failed = jest.fn();
    for (let i = 0; i < 8; i++)
      expect(queue.enqueue(true, process, failed)).toBe('queued');
    expect(queue.enqueue(true, process, failed)).toBe('dropped');
    for (let i = 0; i < 8; i++)
      expect(queue.enqueue(false, process, failed)).toBe('queued');
    expect(queue.enqueue(false, process, failed)).toBe('overflow');
    release();
    await new Promise((resolve) => setImmediate(resolve));
    expect(failed).not.toHaveBeenCalled();
  });
});
