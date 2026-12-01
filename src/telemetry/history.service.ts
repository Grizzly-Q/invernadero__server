import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { PublicUser } from '../users/user.types';
import { MeasurementEntity } from './entities/measurement.entity';
import { MonitoringAccessService } from './monitoring/monitoring-access.service';
import type { HistoryQueryDto } from './dto/history-query.dto';

/** Resuelve ventanas móviles o explícitas sin depender de la zona horaria del servidor. */
export function historyRange(query: HistoryQueryDto, now = new Date()) {
  if (query.period && (query.from || query.to))
    throw new BadRequestException('No combinar period con from o to.');
  if (!!query.from !== !!query.to)
    throw new BadRequestException('from y to deben enviarse juntos.');
  const to = query.to ? new Date(query.to) : now;
  const from = query.from
    ? new Date(query.from)
    : new Date(to.getTime() - (query.period === 'week' ? 7 : 1) * 86400000);
  const duration = to.getTime() - from.getTime();
  if (!Number.isFinite(duration) || duration <= 0 || duration > 31 * 86400000)
    throw new BadRequestException(
      'El rango debe ser positivo y de hasta 31 días.',
    );
  return { from, to };
}

/** Consulta historial persistido con los mismos permisos de sensor que el monitoreo. */
@Injectable()
export class HistoryService {
  constructor(
    private readonly source: DataSource,
    private readonly access: MonitoringAccessService,
  ) {}

  /**
   * Recupera la última muestra persistida sin restringir su antigüedad ni exigir conexión del ESP32.
   * @param user Usuario humano cuya pertenencia se verifica antes de leer mediciones.
   * @param sensorId Identificador del sensor autorizado.
   * @returns Sensor y lectura más reciente, o lectura null si nunca tuvo muestras con fecha.
   * @throws ForbiddenException si falta pertenencia; NotFoundException si el sensor no existe.
   */
  async latest(user: PublicUser, sensorId: string) {
    const sensor = await this.access.sensor(user, sensorId);
    const time = 'COALESCE(m.measuredAt, m.receivedAt)';
    const reading = await this.source
      .getRepository(MeasurementEntity)
      .createQueryBuilder('m')
      .select('CAST(m.id AS text)', 'id')
      .addSelect('CAST(m.value AS double precision)', 'value')
      .addSelect(time, 'timestamp')
      .where('m.sensorId = :sensorId', { sensorId })
      .andWhere(`${time} IS NOT NULL`)
      .orderBy(time, 'DESC')
      .addOrderBy('m.id', 'DESC')
      .limit(1)
      .getRawOne<{ id: string; value: number; timestamp: Date }>();
    return {
      sensor: { id: sensor.id, controllerId: sensor.controllerId, type: sensor.type, unit: sensor.unit },
      reading: reading ?? null,
    };
  }

  /**
   * Devuelve estadísticas de todo el periodo y una página de muestras o grupos horarios UTC.
   * Usa fecha medida, o recepción si falta; el límite superior es exclusivo.
   * @throws ForbiddenException si el usuario no tiene acceso al invernadero.
   * @throws NotFoundException si el sensor no existe.
   * @throws BadRequestException si la combinación de filtros es inválida.
   */
  async get(user: PublicUser, sensorId: string, query: HistoryQueryDto) {
    const range = historyRange(query);
    const sensor = await this.access.sensor(user, sensorId);
    if (this.source.options.type !== 'postgres')
      throw new Error('El historial requiere PostgreSQL.');
    // La fecha de recepci�n permite consultar lecturas tomadas sin reloj sincronizado.
    const time = 'COALESCE(m.measuredAt, m.receivedAt)';
    return this.source.transaction('REPEATABLE READ', async (manager) => {
      const base = manager
        .getRepository(MeasurementEntity)
        .createQueryBuilder('m')
        .where('m.sensorId = :sensorId', { sensorId })
        .andWhere(`${time} >= :from AND ${time} < :to`, {
          from: range.from,
          to: range.to,
        });
      const summary = await base
        .clone()
        .select('COUNT(*)::text', 'count')
        .addSelect('MIN(m.value)::float8', 'minimum')
        .addSelect('MAX(m.value)::float8', 'maximum')
        .addSelect('AVG(m.value)::float8', 'average')
        .getRawOne<{
          count: string;
          minimum: number | null;
          maximum: number | null;
          average: number | null;
        }>();
      if (!summary)
        throw new Error('No se pudo calcular el resumen de mediciones.');
      const grouped = query.groupBy === 'hour';
      const bucket = `date_trunc('hour', ${time}, 'UTC')`;
      const total = grouped
        ? await base
            .clone()
            .select(`COUNT(DISTINCT ${bucket})::text`, 'count')
            .getRawOne<{ count: string }>()
        : summary;
      if (!total)
        throw new Error('No se pudo contar el historial de mediciones.');
      const page = base.clone();
      if (grouped) {
        page
          .select(bucket, 'bucketStart')
          .addSelect('COUNT(*)::text', 'count')
          .addSelect('MIN(m.value)::float8', 'minimum')
          .addSelect('MAX(m.value)::float8', 'maximum')
          .addSelect('AVG(m.value)::float8', 'average')
          .groupBy(bucket)
          .orderBy(bucket, 'ASC');
      } else {
        page
          .select('CAST(m.id AS text)', 'id')
          .addSelect('m.readingId', 'readingId')
          .addSelect('CAST(m.value AS double precision)', 'value')
          .addSelect('m.measuredAt', 'measuredAt')
          .addSelect('m.receivedAt', 'receivedAt')
          .addSelect(time, 'timestamp')
          .orderBy(time, 'ASC')
          .addOrderBy('m.id', 'ASC');
      }
      const items: unknown[] = await page
        .limit(query.limit)
        .offset((query.page - 1) * query.limit)
        .getRawMany();
      return {
        sensor: {
          id: sensor.id,
          controllerId: sensor.controllerId,
          type: sensor.type,
          unit: sensor.unit,
        },
        range: { from: range.from.toISOString(), to: range.to.toISOString() },
        groupBy: query.groupBy,
        summary,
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
