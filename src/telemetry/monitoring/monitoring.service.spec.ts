import { UnauthorizedException } from '@nestjs/common';
import type { AuthService } from '../../auth/auth.service';
import type { ControllerCredentialsService } from '../../controllers/controller-credentials.service';
import { SensorEntity } from '../entities/sensor.entity';
import type { MonitoringAccessService } from './monitoring-access.service';
import { MonitoringService, type LiveReadingEvent } from './monitoring.service';
import type { ControllerIdentity } from '../../controllers/controller.types';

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
  it('espera a guardar la desconexión antes de admitir la reconexión', async () => {
    const service = new MonitoringService(
      {} as AuthService,
      {
        verifyIdentity: jest.fn().mockResolvedValue(undefined),
      } as unknown as ControllerCredentialsService,
      {} as MonitoringAccessService,
    );
    const identity = { id: '1' } as Parameters<
      MonitoringService['addDevice']
    >[0];
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    service.manualPumpDisconnected = jest.fn(() => pending);
    const previous = await service.addDevice(
      identity,
      jest.fn().mockReturnValue(true),
      jest.fn(),
    );
    service.removeDevice('1', previous);
    let ready = false;
    const reconnect = service
      .addDevice(identity, jest.fn().mockReturnValue(true), jest.fn())
      .then(() => {
        ready = true;
      });
    await new Promise((resolve) => setImmediate(resolve));
    expect(ready).toBe(false);
    release();
    await reconnect;
    expect(ready).toBe(true);
    service.close();
  });
  it('confirma el fin manual solo después de que su consumidor lo persiste', async () => {
    const service = new MonitoringService(
      {} as AuthService,
      {
        verifyIdentity: jest.fn().mockResolvedValue(undefined),
      } as unknown as ControllerCredentialsService,
      {} as MonitoringAccessService,
    );
    const send = jest.fn().mockReturnValue(true);
    const id = await service.addDevice(
      { id: '1' } as Parameters<MonitoringService['addDevice']>[0],
      send,
      jest.fn(),
    );
    let release!: () => void;
    let entered!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const receiving = new Promise<void>((resolve) => {
      entered = resolve;
    });
    service.manualPumpEvents = jest.fn(async () => {
      entered();
      await pending;
    });
    const requestId = '3d819f26-6ef5-4a19-9fa6-eb8120a6f902';
    const attempt = service.deviceMessage('1', id, {
      type: 'irrigation.finished',
      requestId,
      reason: 'finished',
    });
    await receiving;
    expect(send).not.toHaveBeenCalled();
    release();
    await attempt;
    expect(send).toHaveBeenCalledWith({
      type: 'irrigation.finished.ack',
      requestId,
    });
    service.manualPumpEvents = jest
      .fn()
      .mockRejectedValue(new Error('Fallo de persistencia'));
    send.mockClear();
    await expect(
      service.deviceMessage('1', id, {
        type: 'irrigation.finished',
        requestId,
        reason: 'finished',
      }),
    ).rejects.toThrow('Fallo de persistencia');
    expect(send).not.toHaveBeenCalled();
    service.close();
  });
  it('renueva el interés interno sin espectadores y lo libera al cancelar', async () => {
    jest.useFakeTimers();
    const service = new MonitoringService(
      {} as AuthService,
      {
        verifyIdentity: jest.fn().mockResolvedValue(undefined),
      } as unknown as ControllerCredentialsService,
      {} as MonitoringAccessService,
    );
    const send = jest.fn().mockReturnValue(true);
    try {
      await service.addDevice(
        { id: '1' } as Parameters<MonitoringService['addDevice']>[0],
        send,
        jest.fn(),
      );
      const cancel = service.subscribeReadings('2', '1', jest.fn(), 1000);
      // Mantiene muestras y renovaciones durante 80 segundos, superando la concesión inicial.
      for (let step = 0; step < 20; step++) {
        const command = send.mock.calls.at(-1)![0] as { requestId: string };
        service.sessions.acknowledge('1', '2', command.requestId, true, 2000);
        expect(
          service.sessions.accept('1', '2', command.requestId, step),
        ).toHaveLength(1);
        jest.advanceTimersByTime(4000);
        await service.sweep();
      }
      cancel();
      expect(send).toHaveBeenLastCalledWith(
        expect.objectContaining({ type: 'monitoring.stop' }),
      );
      const count = send.mock.calls.length;
      jest.advanceTimersByTime(65000);
      await service.sweep();
      expect(send).toHaveBeenCalledTimes(count);
    } finally {
      service.close();
      jest.useRealTimers();
    }
  });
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

describe('Suscriptor interno de lecturas rápidas', () => {
  // Identidad ficticia del ESP32; la credencial siempre se verifica con el servicio real.
  const identity: ControllerIdentity = {
    id: 'controlador',
    greenhouseId: 'invernadero',
    credentialId: 'credencial',
  };

  /** Monta un servicio con credenciales simuladas para enrutar lecturas sin PostgreSQL. */
  function crearServicio() {
    const sensor = Object.assign(new SensorEntity(), {
      id: '1',
      controllerId: 'controlador',
      type: 'Temperatura',
      unit: 'C',
    });
    const credentials = {
      verifyIdentity: jest.fn().mockResolvedValue(undefined),
      withController: jest.fn(
        async (
          _identity: ControllerIdentity,
          fn: (
            controller: { id: string; greenhouseId: string },
            manager: { findOneBy: () => Promise<SensorEntity> },
          ) => Promise<unknown>,
        ) =>
          fn(
            { id: 'controlador', greenhouseId: 'invernadero' },
            { findOneBy: () => Promise.resolve(sensor) },
          ),
      ),
    };
    const service = new MonitoringService(
      {} as AuthService,
      credentials as unknown as ControllerCredentialsService,
      {} as MonitoringAccessService,
    );
    return { service, credentials };
  }

  /** Mensaje válido de lectura en vivo, tal como lo envía el firmware del ESP32. */
  const lectura = {
    type: 'monitoring.reading',
    sensorId: '1',
    readingId: 'lectura-1',
    value: 35.5,
    requestId: '11111111-1111-4111-8111-111111111111',
    sequence: 7,
  };

  /** Espera a que la cola de promesas del despacho asíncrono se vacíe por completo. */
  const descansar = () =>
    new Promise<void>((resolve) => setImmediate(() => resolve()));

  it('entrega la lectura al suscriptor aunque nadie esté mirando ese sensor en vivo', async () => {
    const { service } = crearServicio();
    const recibidas: LiveReadingEvent[] = [];
    // El motor de notificaciones se suscribe igual que lo hace NotificationsService.
    service.subscribeReadings((event) => {
      recibidas.push(event);
    });
    const connectionId = await service.addDevice(
      identity,
      jest.fn(),
      jest.fn(),
    );

    // Ningún espectador inició monitoreo: sessions.accept() devolverá cero receptores.
    await service.deviceMessage('controlador', connectionId, lectura);
    await descansar();

    expect(recibidas).toHaveLength(1);
    expect(recibidas[0]).toMatchObject({
      sensorId: '1',
      controllerId: 'controlador',
      greenhouseId: 'invernadero',
      type: 'Temperatura',
      value: 35.5,
      requestId: lectura.requestId,
      sequence: 7,
    });
    service.close();
  });

  it('deja de recibir lecturas al cancelar la suscripción', async () => {
    const { service } = crearServicio();
    const recibidas: LiveReadingEvent[] = [];
    const cancelar = service.subscribeReadings((event) => {
      recibidas.push(event);
    });
    const connectionId = await service.addDevice(
      identity,
      jest.fn(),
      jest.fn(),
    );

    cancelar();
    await service.deviceMessage('controlador', connectionId, lectura);
    await descansar();

    expect(recibidas).toHaveLength(0);
    service.close();
  });

  it('sigue procesando la lectura aunque un suscriptor lance una excepción', async () => {
    const { service } = crearServicio();
    const posterior: LiveReadingEvent[] = [];
    service.subscribeReadings(() => {
      throw new Error('Fallo deliberado de un consumidor.');
    });
    service.subscribeReadings((event) => {
      posterior.push(event);
    });
    const connectionId = await service.addDevice(
      identity,
      jest.fn(),
      jest.fn(),
    );

    await expect(
      service.deviceMessage('controlador', connectionId, lectura),
    ).resolves.toBeUndefined();
    await descansar();

    expect(posterior).toHaveLength(1);
    service.close();
  });
});
