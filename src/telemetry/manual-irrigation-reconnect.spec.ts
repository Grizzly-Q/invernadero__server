import { DataSource } from 'typeorm';
import { ManualIrrigationService } from './manual-irrigation.service';
import { MonitoringService } from './monitoring/monitoring.service';
import { GreenhouseAccessService } from '../greenhouses/greenhouse-access.service';
import { ControllerEntity } from '../controllers/entities/controller.entity';

describe('Reconciliación al reconectar el controlador', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  function setup() {
    let open = true;
    let connected = true;
    const execution = { requestId: '3d819f26-6ef5-4a19-9fa6-eb8120a6f902' };
    const repo = {
      update: jest.fn().mockResolvedValue(undefined),
      findOneBy: jest.fn(async () => (open ? execution : null)),
    };
    const source = {
      getRepository: jest.fn((entity) =>
        entity === ControllerEntity
          ? { findOneBy: async () => ({ greenhouseId: '2' }) }
          : repo,
      ),
    };
    const monitoring = {
      isDeviceConnection: jest.fn(() => connected),
      sendManualPump: jest.fn().mockResolvedValue(undefined),
    } as unknown as MonitoringService;
    const service = new ManualIrrigationService(
      source as unknown as DataSource,
      {} as GreenhouseAccessService,
      monitoring,
    );
    return {
      service,
      monitoring,
      execution,
      close: () => {
        open = false;
      },
      disconnect: () => {
        connected = false;
      },
    };
  }

  it('envía solo paradas para la ejecución incierta y cesa cuando se confirma', async () => {
    const { service, monitoring, execution, close } = setup();
    await service.onModuleInit();
    monitoring.manualPumpConnected!('2', 'conexion');
    await jest.advanceTimersByTimeAsync(0);
    expect(monitoring.sendManualPump).toHaveBeenCalledWith(
      '2',
      { type: 'irrigation.stop', requestId: execution.requestId },
      'conexion',
    );
    close();
    await jest.advanceTimersByTimeAsync(10000);
    expect(monitoring.sendManualPump).toHaveBeenCalledTimes(1);
  });

  it('limita a tres intentos y no envía tras perder la conexión', async () => {
    const { service, monitoring, disconnect } = setup();
    await service.onModuleInit();
    monitoring.manualPumpConnected!('2', 'conexion');
    await jest.advanceTimersByTimeAsync(10000);
    expect(monitoring.sendManualPump).toHaveBeenCalledTimes(3);
    disconnect();
    monitoring.manualPumpConnected!('2', 'antigua');
    await jest.advanceTimersByTimeAsync(10000);
    expect(monitoring.sendManualPump).toHaveBeenCalledTimes(3);
  });
});
