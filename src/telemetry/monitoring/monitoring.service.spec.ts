import { UnauthorizedException } from '@nestjs/common';
import type { AuthService } from '../../auth/auth.service';
import type { ControllerCredentialsService } from '../../controllers/controller-credentials.service';
import type { ControllerIdentity } from '../../controllers/controller.types';
import { SensorEntity } from '../entities/sensor.entity';
import type { MonitoringAccessService } from './monitoring-access.service';
import { MonitoringService, type LiveReadingEvent } from './monitoring.service';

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
