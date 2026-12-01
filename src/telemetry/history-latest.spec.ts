import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { HistoryService } from './history.service';
import { MonitoringAccessService } from './monitoring/monitoring-access.service';
import type { PublicUser } from '../users/user.types';

describe('Última medición persistida', () => {
  const user = { id: '1' } as PublicUser;

  /** Sustituye PostgreSQL para comprobar autorización y orden sin contactar equipos reales. */
  function setup(reading: unknown) {
    const query = {
      select: jest.fn().mockReturnThis(), addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(), andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(), addOrderBy: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(), getRawOne: jest.fn().mockResolvedValue(reading),
    };
    const source = { getRepository: jest.fn().mockReturnValue({ createQueryBuilder: () => query }) };
    const access = { sensor: jest.fn().mockResolvedValue({ id: '9', controllerId: '7', type: 'Temperatura', unit: '°C' }) };
    const service = new HistoryService(source as unknown as DataSource, access as unknown as MonitoringAccessService);
    return { query, source, access, service };
  }

  it('limita a una muestra y desempata por id sin ventana temporal', async () => {
    const reading = { id: '3', value: 0, timestamp: new Date('2025-01-01T00:00:00Z') };
    const { service, query, access } = setup(reading);
    expect((await service.latest(user, '9')).reading).toEqual(reading);
    expect(access.sensor).toHaveBeenCalledWith(user, '9');
    expect(query.orderBy).toHaveBeenCalledWith('COALESCE(m.measuredAt, m.receivedAt)', 'DESC');
    expect(query.addOrderBy).toHaveBeenCalledWith('m.id', 'DESC');
    expect(query.limit).toHaveBeenCalledWith(1);
    expect(query.andWhere).toHaveBeenCalledWith('COALESCE(m.measuredAt, m.receivedAt) IS NOT NULL');
  });

  it('devuelve null cuando no existen muestras', async () => {
    expect((await setup(undefined).service.latest(user, '9')).reading).toBeNull();
  });

  it('no consulta mediciones si falla la autorización', async () => {
    const { service, source, access } = setup(undefined);
    access.sensor.mockRejectedValue(new Error('Sin acceso'));
    await expect(service.latest(user, '9')).rejects.toThrow('Sin acceso');
    expect(source.getRepository).not.toHaveBeenCalled();
  });
});
