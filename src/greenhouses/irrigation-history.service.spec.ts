import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { DataSource } from 'typeorm';
import type { GreenhouseAccessService } from './greenhouse-access.service';
import { IrrigationHistoryQueryDto } from './irrigation-history.dto';
import { IrrigationHistoryService } from './irrigation-history.service';

describe('Historial de riegos', () => {
  const access = { require: jest.fn(), schema: () => '"prueba"' };
  const builder = {
    where: jest.fn(),
    andWhere: jest.fn(),
    clone: jest.fn(),
    leftJoin: jest.fn(),
    select: jest.fn(),
    addSelect: jest.fn(),
    orderBy: jest.fn(),
    addOrderBy: jest.fn(),
    limit: jest.fn(),
    offset: jest.fn(),
    getRawOne: jest.fn(),
    getRawMany: jest.fn(),
  };
  const manager = {
    getRepository: jest.fn(() => ({ createQueryBuilder: () => builder })),
  };
  const source = {
    transaction: jest.fn((_isolation, work: (manager: unknown) => unknown) =>
      work(manager),
    ),
  };
  const service = new IrrigationHistoryService(
    source as unknown as DataSource,
    access as unknown as GreenhouseAccessService,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    access.require.mockReset().mockResolvedValue('ADMIN');
    for (const method of [
      'where',
      'andWhere',
      'clone',
      'leftJoin',
      'select',
      'addSelect',
      'orderBy',
      'addOrderBy',
      'limit',
      'offset',
    ] as const)
      builder[method].mockReturnValue(builder);
    builder.getRawOne.mockResolvedValue({ count: '1' });
    builder.getRawMany.mockResolvedValue([
      {
        id: '4',
        mode: 'Manual',
        status: 'EnEjecucion',
        durationSeconds: null,
        user: { id: 'uuid', name: 'Ana' },
      },
    ]);
  });

  it('aplica filtros al invernadero autorizado y devuelve paginación', async () => {
    const dto = Object.assign(new IrrigationHistoryQueryDto(), {
      from: '2026-01-01',
      to: '2026-01-31',
      mode: 'Manual',
    });
    const result = await service.list('usuario', '2', dto);
    expect(access.require).toHaveBeenCalledWith('usuario', '2');
    expect(builder.where).toHaveBeenCalledWith(expect.any(String), {
      greenhouseId: '2',
    });
    expect(builder.andWhere).toHaveBeenCalledWith(
      expect.stringContaining('CAST(:to AS date) + 1'),
      { to: '2026-01-31' },
    );
    expect(builder.andWhere).toHaveBeenCalledWith(expect.any(String), {
      mode: 'Manual',
    });
    expect(builder.limit).toHaveBeenCalledWith(10);
    expect(result.pagination).toEqual({
      page: 1,
      limit: 10,
      total: '1',
      hasNext: false,
    });
    expect(result.items[0]).toMatchObject({
      status: 'EnEjecucion',
      durationSeconds: null,
    });
  });

  it('rechaza fechas invertidas y accesos de otros invernaderos', async () => {
    await expect(
      service.list(
        'u',
        '2',
        Object.assign(new IrrigationHistoryQueryDto(), {
          from: '2026-02-01',
          to: '2026-01-01',
        }),
      ),
    ).rejects.toThrow('from no puede ser posterior');
    access.require.mockRejectedValueOnce(new ForbiddenException());
    await expect(
      service.list('u', '2', new IrrigationHistoryQueryDto()),
    ).rejects.toThrow(ForbiddenException);
    expect(source.transaction).not.toHaveBeenCalled();
  });

  it('valida fechas reales, modo y paginación recibidos por HTTP', async () => {
    for (const value of [
      { from: '2026-02-30' },
      { from: '2026-01-01T00:00:00Z' },
      { mode: 'automatico' },
      { page: '0' },
      { limit: '501' },
    ]) {
      expect(
        (await validate(plainToInstance(IrrigationHistoryQueryDto, value)))
          .length,
      ).toBeGreaterThan(0);
    }
    expect(
      await validate(
        plainToInstance(IrrigationHistoryQueryDto, {
          from: '2026-02-28',
          to: '2026-03-01',
          mode: 'Automatico',
          page: '2',
        }),
      ),
    ).toHaveLength(0);
  });
});
