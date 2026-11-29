import { UnauthorizedException } from '@nestjs/common';
import type { AuthService } from '../../auth/auth.service';
import type { ControllerCredentialsService } from '../../controllers/controller-credentials.service';
import { SensorEntity } from '../entities/sensor.entity';
import type { MonitoringAccessService } from './monitoring-access.service';
import { MonitoringService } from './monitoring.service';

describe('Revocación durante la autorización de monitoreo', () => {
  it('no inicia un sensor si la sesión se cerró mientras PostgreSQL comprobaba permisos', async () => {
    let valid = true;
    let release!: (sensor: SensorEntity) => void;
    let entered!: () => void;
    const databasePending = new Promise<SensorEntity>((resolve) => {
      release = resolve;
    });
    const databaseEntered = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const auth = {
      authenticate: jest.fn(() =>
        valid
          ? Promise.resolve({
              user: { id: 'usuario' },
              sessionId: 'sesion',
            })
          : Promise.reject(new UnauthorizedException()),
      ),
    };
    const access = {
      sensor: jest.fn(() => {
        entered();
        return databasePending;
      }),
    };
    const service = new MonitoringService(
      auth as unknown as AuthService,
      {} as ControllerCredentialsService,
      access as unknown as MonitoringAccessService,
    );
    await service.addViewer('conexion', 'jwt-ficticio', jest.fn(), jest.fn());
    const attempt = service.start('conexion', { sensorId: '1' });
    await databaseEntered;
    valid = false;
    release(Object.assign(new SensorEntity(), { id: '1', controllerId: '1' }));
    await expect(attempt).rejects.toThrow(UnauthorizedException);
    expect(service.sessions.sensors('conexion')).toEqual([]);
    service.close();
  });
});

describe('Suscripciones internas de lecturas', () => {
  it('comparte lecturas aceptadas, restaura al reconectar y cancela el interés', async () => {
    const sensor = Object.assign(new SensorEntity(), {
      id: '2',
      controllerId: '1',
      type: 'Temperatura',
      unit: '°C',
    });
    const credentials = {
      verifyIdentity: jest.fn().mockResolvedValue(undefined),
      withController: jest.fn(
        (_identity, work: (controller: unknown, manager: unknown) => unknown) =>
          work(
            { id: '1', greenhouseId: '3' },
            { findOneBy: jest.fn().mockResolvedValue(sensor) },
          ),
      ),
    };
    const service = new MonitoringService(
      {} as AuthService,
      credentials as unknown as ControllerCredentialsService,
      {} as MonitoringAccessService,
    );
    const callback = jest.fn();
    const send = jest.fn().mockReturnValue(true);
    const cancel = service.subscribeReadings('2', '1', callback);
    expect(send).not.toHaveBeenCalled();
    const identity = { id: '1' } as Parameters<
      MonitoringService['addDevice']
    >[0];
    const connection = await service.addDevice(identity, send, jest.fn());
    const command = send.mock.calls[0][0] as { requestId: string };
    service.sessions.acknowledge('1', '2', command.requestId, true, 1000);
    await service.deviceMessage('1', connection, {
      type: 'monitoring.reading',
      sensorId: '2',
      readingId: 'a:1',
      requestId: command.requestId,
      sequence: 1,
      value: 14,
      measuredAt: '2026-01-01T00:00:00Z',
    });
    await Promise.resolve();
    expect(callback).toHaveBeenCalledWith(
      expect.objectContaining({ sensorId: '2', greenhouseId: '3', value: 14 }),
    );
    service.removeDevice('1', connection);
    const before = send.mock.calls.length;
    await service.addDevice(identity, send, jest.fn());
    expect(send.mock.calls.length).toBeGreaterThan(before);
    cancel();
    cancel();
    expect(send).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'monitoring.stop', sensorId: '2' }),
    );
    service.close();
  });
});
