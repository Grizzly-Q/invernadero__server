import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { DataSource, In, Not, IsNull } from 'typeorm';
import { ControllerEntity } from '../controllers/entities/controller.entity';
import { GreenhouseEntity } from '../db/entities/greenhouse.entity';
import { UserEntity } from '../users/entities/user.entity';
import { GreenhouseAccessService } from '../greenhouses/greenhouse-access.service';
import { IrrigationExecutionEntity } from '../greenhouses/entities/irrigation-execution.entity';
import { MonitoringService } from './monitoring/monitoring.service';
import type { ManualPumpEvent } from './monitoring/manual-pump.types';
import { Role } from '../users/role.enum';

const OPEN = ['Solicitado', 'EnEjecucion', 'Desconocido'] as const;
// Las nuevas ejecuciones usan UTC explícito en las columnas históricas sin zona.
const utc = () => "timezone('UTC', clock_timestamp())";

/** Persiste la intención antes de enviar y solo cierra el riego con confirmación del equipo. */
@Injectable()
export class ManualIrrigationService implements OnModuleInit {
  constructor(
    private readonly source: DataSource,
    private readonly access: GreenhouseAccessService,
    private readonly monitoring: MonitoringService,
  ) {}

  /** Tras reiniciar no supone que un riego abierto terminó ni vuelve a encender la bomba. */
  async onModuleInit() {
    await this.source
      .getRepository(IrrigationExecutionEntity)
      .update(
        { requestId: Not(IsNull()), status: In([...OPEN]) },
        { status: 'Desconocido' },
      );
    this.monitoring.manualPumpEvents = (id, event) =>
      this.handleEvent(id, event);
    this.monitoring.manualPumpDisconnected = async (id) => {
      const c = await this.controller(id);
      await this.source.getRepository(IrrigationExecutionEntity).update(
        {
          greenhouseId: c.greenhouseId,
          requestId: Not(IsNull()),
          status: In([...OPEN]),
        },
        { status: 'Desconocido' },
      );
    };
    this.monitoring.manualPumpConnected = (id, connectionId) => {
      void this.reconcileOnReconnect(id, connectionId, 0);
    };
  }

  /** Reintenta la parada de un riego manual incierto; solo el ESP32 puede confirmar su cierre. */
  private async reconcileOnReconnect(
    id: string,
    connectionId: string,
    attempt: number,
  ): Promise<void> {
    if (!this.monitoring.isDeviceConnection(id, connectionId)) return;
    try {
      const controller = await this.controller(id);
      const row = await this.source
        .getRepository(IrrigationExecutionEntity)
        .findOneBy({
          greenhouseId: controller.greenhouseId,
          mode: 'Manual',
          status: 'Desconocido',
          requestId: Not(IsNull()),
        });
      if (!row || !this.monitoring.isDeviceConnection(id, connectionId)) return;
      await this.monitoring.sendManualPump(
        id,
        { type: 'irrigation.stop', requestId: row.requestId! },
        connectionId,
      );
    } catch {
      new Logger(ManualIrrigationService.name).warn(
        'No se pudo enviar la parada de reconciliación.',
      );
    }
    if (attempt < 2 && this.monitoring.isDeviceConnection(id, connectionId)) {
      const timer = setTimeout(
        () => void this.reconcileOnReconnect(id, connectionId, attempt + 1),
        3000,
      );
      timer.unref();
    }
  }

  /** Comprueba ausencia de riegos abiertos antes de permitir la prueba de tres segundos. */
  async assertNoOpen(controllerId: string) {
    const c = await this.controller(controllerId);
    if (
      await this.source
        .getRepository(IrrigationExecutionEntity)
        .existsBy({ greenhouseId: c.greenhouseId, status: In([...OPEN]) })
    )
      throw new ConflictException(
        'Hay un riego abierto o sin confirmar. Solicita su parada antes de iniciar otro.',
      );
  }

  private async controller(id: string) {
    const c = await this.source
      .getRepository(ControllerEntity)
      .findOneBy({ id });
    if (!c) throw new NotFoundException('Controlador no encontrado.');
    return c;
  }

  /** Crea una solicitud idempotente de 1 a 30 minutos; nunca repite un encendido con el mismo UUID. */
  async start(
    userId: string,
    controllerId: string,
    requestId: string,
    durationMinutes: number,
  ) {
    const c = await this.controller(controllerId);
    await this.access.require(userId, c.greenhouseId, [Role.ADMIN]);
    const old = await this.source
      .getRepository(IrrigationExecutionEntity)
      .findOneBy({ requestId });
    if (old)
      return this.sameRequest(old, c.greenhouseId, userId, durationMinutes);
    await this.monitoring.sendManualPump(controllerId);
    const result = await this.source.transaction(async (manager) => {
      const g = await manager.findOne(GreenhouseEntity, {
        where: { id: c.greenhouseId },
        lock: { mode: 'pessimistic_write' },
      });
      const device = await manager.findOne(ControllerEntity, {
        where: { id: controllerId },
        lock: { mode: 'pessimistic_write' },
      });
      await this.access.require(userId, c.greenhouseId, [Role.ADMIN], manager);
      if (
        !device?.active ||
        !g ||
        g.status !== 'Activo' ||
        g.operationMode !== 'Manual'
      )
        throw new ConflictException(
          'Se requiere invernadero activo en modo Manual y controlador habilitado.',
        );
      const previous = await manager.findOneBy(IrrigationExecutionEntity, {
        requestId,
      });
      if (previous) return { row: previous, created: false };
      if (
        await manager.existsBy(IrrigationExecutionEntity, {
          greenhouseId: c.greenhouseId,
          status: In([...OPEN]),
        })
      )
        throw new ConflictException('Ya existe un riego abierto.');
      const user = await manager.findOneByOrFail(UserEntity, { id: userId });
      const row = await manager.save(
        IrrigationExecutionEntity,
        manager.create(IrrigationExecutionEntity, {
          greenhouseId: c.greenhouseId,
          userId: user.databaseId,
          configurationId: null,
          mode: 'Manual',
          status: 'Solicitado',
          scheduledDuration: durationMinutes,
          requestId,
        }),
      );
      // Evita depender de la zona horaria del proceso Node para fechas nuevas.
      await manager.update(IrrigationExecutionEntity, row.id, {
        startedAt: utc,
      });
      return { row, created: true };
    });
    if (!result.created)
      return this.sameRequest(
        result.row,
        c.greenhouseId,
        userId,
        durationMinutes,
      );
    await this.dispatchReserved(controllerId, result.row);
    return this.status(userId, controllerId, result.row.id);
  }

  /** Envía una única vez una solicitud ya persistida, sea manual o automática. */
  async dispatchReserved(
    controllerId: string,
    row: IrrigationExecutionEntity,
  ): Promise<void> {
    try {
      await this.monitoring.sendManualPump(controllerId, {
        type: 'irrigation.start',
        requestId: row.requestId!,
        durationMinutes: row.scheduledDuration!,
        mode: row.mode,
        expiresAt: Date.now() + 4000,
      });
    } catch (error) {
      await this.source
        .getRepository(IrrigationExecutionEntity)
        .update(
          { id: row.id, status: 'Solicitado' },
          { status: 'Desconocido' },
        );
      throw error;
    }
  }

  /** Reutilizar un UUID con otro usuario o parámetros se rechaza sin volver a enviar una orden. */
  private async sameRequest(
    row: IrrigationExecutionEntity,
    greenhouseId: string,
    userId: string,
    minutes: number,
  ) {
    const user = await this.source
      .getRepository(UserEntity)
      .findOneByOrFail({ id: userId });
    if (
      row.greenhouseId !== greenhouseId ||
      row.userId !== user.databaseId ||
      row.scheduledDuration !== minutes
    )
      throw new ConflictException(
        'requestId ya se utilizó con otros parámetros.',
      );
    return this.publicResult(row);
  }

  /** Consulta el estado persistido sin afirmar que el equipo esté conectado. */
  async status(
    userId: string,
    controllerId: string,
    id: string,
    mode: 'Manual' | 'Automatico' = 'Manual',
  ) {
    const c = await this.controller(controllerId);
    await this.access.require(userId, c.greenhouseId, [Role.ADMIN]);
    const row = await this.source
      .getRepository(IrrigationExecutionEntity)
      .findOneBy({ id, greenhouseId: c.greenhouseId, mode });
    if (!row?.requestId)
      throw new NotFoundException('Solicitud de riego no encontrada.');
    if (row.status === 'Solicitado' || row.status === 'EnEjecucion') {
      await this.source
        .getRepository(IrrigationExecutionEntity)
        .createQueryBuilder()
        .update()
        .set({ status: 'Desconocido' })
        .where('"idEjecucionRiego" = :id', { id: row.id })
        .andWhere(
          `(("estadoRiego" = 'Solicitado' AND "fechaHoraInicio" < ${utc()} - interval '10 seconds') OR ("estadoRiego" = 'EnEjecucion' AND "fechaHoraInicio" + "duracionProgramada" * interval '1 minute' < ${utc()} - interval '10 seconds'))`,
        )
        .execute();
      return this.publicResult(
        await this.source
          .getRepository(IrrigationExecutionEntity)
          .findOneByOrFail({ id: row.id }),
      );
    }
    return this.publicResult(row);
  }

  private publicResult(row: IrrigationExecutionEntity) {
    return {
      id: row.id,
      greenhouseId: row.greenhouseId,
      requestId: row.requestId,
      status: row.status,
      durationMinutes: row.scheduledDuration,
    };
  }

  /** Envía parada; el historial se cierra únicamente cuando el ESP32 confirma salida apagada. */
  async stop(
    userId: string,
    controllerId: string,
    id: string,
    mode: 'Manual' | 'Automatico' = 'Manual',
  ) {
    const row = await this.status(userId, controllerId, id, mode);
    if (OPEN.includes(row.status as (typeof OPEN)[number]))
      await this.monitoring.sendManualPump(controllerId, {
        type: 'irrigation.stop',
        requestId: row.requestId!,
      });
    return this.status(userId, controllerId, id, mode);
  }

  /** Procesa eventos autenticados; ignora repetidos y no convierte un resultado terminal en abierto. */
  async handleEvent(controllerId: string, event: ManualPumpEvent) {
    const c = await this.controller(controllerId);
    await this.source.transaction(async (manager) => {
      const row = await manager.findOne(IrrigationExecutionEntity, {
        where: {
          requestId: event.requestId,
          greenhouseId: c.greenhouseId,
        },
        lock: { mode: 'pessimistic_write' },
      });
      if (!row || !OPEN.includes(row.status as (typeof OPEN)[number])) return;
      if (
        event.type === 'irrigation.finished' ||
        (event.action === 'stop' && event.accepted)
      ) {
        await manager.update(IrrigationExecutionEntity, row.id, {
          status: event.reason === 'finished' ? 'Finalizado' : 'Cancelado',
          endedAt: () => `GREATEST(${utc()}, "fechaHoraInicio")`,
        });
      } else if (
        event.action === 'start' &&
        event.accepted &&
        row.status !== 'EnEjecucion'
      ) {
        await manager.update(IrrigationExecutionEntity, row.id, {
          status: 'EnEjecucion',
          startedAt: utc,
        });
      } else if (
        event.action === 'start' &&
        !event.accepted &&
        row.status === 'Solicitado'
      ) {
        await manager.update(IrrigationExecutionEntity, row.id, {
          status: 'Rechazado',
          endedAt: () => `GREATEST(${utc()}, "fechaHoraInicio")`,
        });
      }
    });
  }
}
