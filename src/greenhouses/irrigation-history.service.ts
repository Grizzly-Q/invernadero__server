import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { IrrigationExecutionEntity } from './entities/irrigation-execution.entity';
import { UserEntity } from '../users/entities/user.entity';
import { GreenhouseAccessService } from './greenhouse-access.service';
import type { IrrigationHistoryQueryDto } from './irrigation-history.dto';

/** Consulta ejecuciones persistidas únicamente para miembros del invernadero. */
@Injectable()
export class IrrigationHistoryService {
  constructor(
    private readonly source: DataSource,
    private readonly access: GreenhouseAccessService,
  ) {}

  /**
   * Devuelve una página de ejecuciones ordenadas desde la más reciente.
   * Las fechas son locales a la base y la duración real se calcula solo con fecha de fin.
   * @throws BadRequestException si el inicio del filtro es posterior al final.
   * @throws ForbiddenException si el usuario no pertenece al invernadero.
   */
  async list(
    userId: string,
    greenhouseId: string,
    query: IrrigationHistoryQueryDto,
  ) {
    if (query.from && query.to && query.from > query.to)
      throw new BadRequestException('from no puede ser posterior a to.');
    await this.access.require(userId, greenhouseId);
    return this.source.transaction('REPEATABLE READ', async (manager) => {
      const base = manager
        .getRepository(IrrigationExecutionEntity)
        .createQueryBuilder('e')
        .where('e.greenhouseId = :greenhouseId', { greenhouseId });
      if (query.from)
        base.andWhere('e.startedAt >= CAST(:from AS date)', {
          from: query.from,
        });
      if (query.to)
        base.andWhere('e.startedAt < (CAST(:to AS date) + 1)', {
          to: query.to,
        });
      if (query.mode) base.andWhere('e.mode = :mode', { mode: query.mode });
      const total = await base
        .clone()
        .select('COUNT(*)::text', 'count')
        .getRawOne<{ count: string }>();
      const items: unknown[] = await base
        .clone()
        .leftJoin(UserEntity, 'u', 'u.databaseId = e.userId')
        .select('CAST(e.id AS text)', 'id')
        .addSelect(
          `to_char(e.startedAt, 'YYYY-MM-DD"T"HH24:MI:SS.US')`,
          'startedAt',
        )
        .addSelect(
          `to_char(e.endedAt, 'YYYY-MM-DD"T"HH24:MI:SS.US')`,
          'endedAt',
        )
        .addSelect('e.mode', 'mode')
        .addSelect('e.status', 'status')
        .addSelect(
          `CASE WHEN e.status = 'Rechazado' THEN NULL ELSE EXTRACT(EPOCH FROM (e.endedAt - e.startedAt))::float8 END`,
          'durationSeconds',
        )
        .addSelect(
          `CASE WHEN e.mode = 'Manual' AND u.databaseId IS NOT NULL THEN json_build_object('id', u.id, 'name', u.name) ELSE NULL END`,
          'user',
        )
        .orderBy('e.startedAt', 'DESC')
        .addOrderBy('e.id', 'DESC')
        .limit(query.limit)
        .offset((query.page - 1) * query.limit)
        .getRawMany();
      if (!total) throw new Error('No se pudo contar el historial de riego.');
      return {
        greenhouseId,
        filters: {
          from: query.from ?? null,
          to: query.to ?? null,
          mode: query.mode ?? null,
        },
        pagination: {
          page: query.page,
          limit: query.limit,
          total: total.count,
          hasNext:
            BigInt(query.page) * BigInt(query.limit) < BigInt(total.count),
        },
        items,
      };
    });
  }
}
