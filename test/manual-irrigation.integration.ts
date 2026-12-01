import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { DataSource, MigrationExecutor } from 'typeorm';
import { RiegoManualConfirmado1792771200013 } from '../src/db/migrations/1792771200013-RiegoManualConfirmado';
import { databaseOptions } from '../src/db/database-options';
import { createBaseline } from './helpers/baseline';
import { GreenhouseEntity } from '../src/db/entities/greenhouse.entity';
import { GreenhouseMembershipEntity } from '../src/db/entities/greenhouse-membership.entity';
import { ControllerEntity } from '../src/controllers/entities/controller.entity';
import { UserEntity } from '../src/users/entities/user.entity';
import { Role } from '../src/users/role.enum';
import { GreenhouseAccessService } from '../src/greenhouses/greenhouse-access.service';
import { ManualIrrigationService } from '../src/telemetry/manual-irrigation.service';
import type { MonitoringService } from '../src/telemetry/monitoring/monitoring.service';
import { IrrigationExecutionEntity } from '../src/greenhouses/entities/irrigation-execution.entity';

/** Comprueba persistencia e idempotencia con PostgreSQL aislado y transporte simulado, sin equipos reales. */
async function main() {
  const url = process.env.MIGRATION_TEST_DATABASE_URL;
  if (!url) throw new Error('Configure MIGRATION_TEST_DATABASE_URL.');
  const schema = `prueba_manual_${randomBytes(8).toString('hex')}`;
  const options = databaseOptions(url);
  const source = new DataSource({
    ...options,
    ssl: process.env.MIGRATION_TEST_SSL === 'false' ? false : options.ssl,
    schema,
    logging: false,
  });
  await source.initialize();
  const runner = source.createQueryRunner();
  try {
    await runner.startTransaction();
    await createBaseline(runner, schema);
    await runner.commitTransaction();
    await source.runMigrations();
    const user = await source.getRepository(UserEntity).save({
      name: 'Prueba',
      email: 'manual@example.invalid',
      passwordHash: 'hash-ficticio',
    });
    const house = await source.getRepository(GreenhouseEntity).save({
      name: 'Prueba',
      location: 'Prueba',
      length: '1',
      width: '1',
      operationMode: 'Manual',
      status: 'Activo',
    });
    await source.getRepository(GreenhouseMembershipEntity).insert({
      userId: user.databaseId,
      greenhouseId: house.id,
      role: Role.ADMIN,
    });
    const controller = await source
      .getRepository(ControllerEntity)
      .save({ greenhouseId: house.id, name: 'Prueba', active: true });
    const sent: unknown[] = [];
    const monitoring = {
      isDeviceConnection: () => true,
      manualPumpConnected: undefined as
        undefined | ((id: string, connectionId: string) => void),
      sendManualPump: async (_id: string, command?: unknown) => {
        if (command) sent.push(command);
      },
    };
    const service = new ManualIrrigationService(
      source,
      new GreenhouseAccessService(source),
      monitoring as unknown as MonitoringService,
    );
    await service.onModuleInit();
    const requestId = randomUUID();
    const first = await service.start(user.id, controller.id, requestId, 1);
    assert.equal(first.status, 'Solicitado');
    assert.equal(sent.length, 1);
    assert.equal(
      (await service.start(user.id, controller.id, requestId, 1)).id,
      first.id,
    );
    assert.equal(sent.length, 1);
    await assert.rejects(service.start(user.id, controller.id, requestId, 2));
    await assert.rejects(
      service.start(user.id, controller.id, randomUUID(), 1),
    );
    await assert.rejects(service.assertNoOpen(controller.id));
    await service.handleEvent(controller.id, {
      type: 'irrigation.ack',
      action: 'start',
      requestId,
      accepted: true,
    });
    assert.equal(
      (await service.status(user.id, controller.id, first.id)).status,
      'EnEjecucion',
    );
    await service.handleEvent(controller.id, {
      type: 'irrigation.finished',
      requestId,
      reason: 'finished',
    });
    await service.handleEvent(controller.id, {
      type: 'irrigation.ack',
      action: 'start',
      requestId,
      accepted: true,
    });
    assert.equal(
      (await service.status(user.id, controller.id, first.id)).status,
      'Finalizado',
    );
    const request2 = randomUUID();
    const second = await service.start(user.id, controller.id, request2, 2);
    await service.stop(user.id, controller.id, second.id);
    assert.equal(
      (await service.status(user.id, controller.id, second.id)).status,
      'Solicitado',
    );
    await service.handleEvent(controller.id, {
      type: 'irrigation.ack',
      action: 'stop',
      requestId: request2,
      accepted: true,
    });
    assert.equal(
      (await service.status(user.id, controller.id, second.id)).status,
      'Cancelado',
    );
    const rejectedId = randomUUID();
    const rejected = await service.start(user.id, controller.id, rejectedId, 1);
    await service.handleEvent(controller.id, {
      type: 'irrigation.ack',
      action: 'start',
      requestId: rejectedId,
      accepted: false,
    });
    assert.equal(
      (await service.status(user.id, controller.id, rejected.id)).status,
      'Rechazado',
    );
    const last = await service.start(user.id, controller.id, randomUUID(), 1);
    await source.getRepository(IrrigationExecutionEntity).update(last.id, {
      startedAt: () =>
        "timezone('UTC', clock_timestamp()) - interval '11 seconds'",
    });
    assert.equal(
      (await service.status(user.id, controller.id, last.id)).status,
      'Desconocido',
    );
    await service.onModuleInit();
    assert.equal(
      (await service.status(user.id, controller.id, last.id)).status,
      'Desconocido',
    );
    const previousSent = sent.length;
    monitoring.manualPumpConnected!(controller.id, 'reconexion');
    for (let i = 0; i < 50 && sent.length === previousSent; i++)
      await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(sent.at(-1), {
      type: 'irrigation.stop',
      requestId: last.requestId,
    });
    assert.equal(
      (await service.status(user.id, controller.id, last.id)).status,
      'Desconocido',
    );
    await service.handleEvent(controller.id, {
      type: 'irrigation.ack',
      requestId: last.requestId!,
      action: 'stop',
      accepted: true,
      reason: 'cancelled',
    });
    assert.equal(
      (await service.status(user.id, controller.id, last.id)).status,
      'Cancelado',
    );
    // Revertir no debe eliminar identidades de operaciones que todavía existen.
    await assert.rejects(
      new RiegoManualConfirmado1792771200013().down(runner),
      /correlación/,
    );
    await source
      .getRepository(IrrigationExecutionEntity)
      .delete({ greenhouseId: house.id });
    while (
      (await new MigrationExecutor(source).getExecutedMigrations()).some(
        (m) => m.name === 'RiegoManualConfirmado1792771200013',
      )
    )
      await source.undoLastMigration();
    await source.runMigrations();
    console.log(
      'Riego manual: solicitud, idempotencia, exclusión, confirmación, rechazo, parada e incertidumbre verificados.',
    );
  } finally {
    if (runner.isTransactionActive) await runner.rollbackTransaction();
    await runner.query(
      `DROP SCHEMA IF EXISTS ${source.driver.escape(schema)} CASCADE`,
    );
    await runner.release();
    await source.destroy();
  }
}
void main().catch((error: unknown) => {
  console.error(
    error instanceof Error ? error.message : 'Error de prueba manual.',
  );
  process.exitCode = 1;
});
