import {
  ConflictException,
  GatewayTimeoutException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PumpTest, type PumpCommand } from './pump-test';

describe('PumpTest', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('espera la confirmación correcta y evita activaciones simultáneas', async () => {
    const pump = new PumpTest();
    let command!: PumpCommand;
    const result = pump.request('1', false, (value) => {
      command = value;
      return true;
    });
    expect(command.durationSeconds).toBe(3);
    expect(() => pump.request('1', false, () => true)).toThrow(
      ConflictException,
    );
    pump.acknowledge('2', command.requestId, true, 'on');
    pump.acknowledge('1', 'otro-id', true, 'on');
    expect(jest.getTimerCount()).toBe(1);
    pump.acknowledge('1', command.requestId, true, 'on');
    await expect(result).resolves.toMatchObject({
      state: 'on',
      durationSeconds: 3,
    });
    expect(() => pump.request('1', false, () => true)).toThrow(
      ConflictException,
    );
  });

  it('no reintenta cuando el equipo no responde', async () => {
    const pump = new PumpTest();
    const send = jest.fn(() => true);
    const result = pump.request('1', false, send);
    const rejection = expect(result).rejects.toBeInstanceOf(
      GatewayTimeoutException,
    );
    jest.advanceTimersByTime(5000);
    await rejection;
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('permite apagar aunque todavía esté pendiente el encendido', async () => {
    const pump = new PumpTest();
    const result = pump.request('1', false, () => true);
    const rejection = expect(result).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    let stop!: PumpCommand;
    const stopped = pump.request('1', true, (value) => {
      stop = value;
      return true;
    });
    pump.acknowledge('1', stop.requestId, true, 'off');
    await rejection;
    await expect(stopped).resolves.toMatchObject({ state: 'off' });
  });

  it('informa rechazo o desconexión sin afirmar que se activó la bomba', async () => {
    const pump = new PumpTest();
    let command!: PumpCommand;
    const result = pump.request('1', false, (value) => {
      command = value;
      return true;
    });
    pump.acknowledge('1', command.requestId, false, 'rejected');
    await expect(result).rejects.toBeInstanceOf(ConflictException);
    await expect(pump.request('2', false, () => false)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
