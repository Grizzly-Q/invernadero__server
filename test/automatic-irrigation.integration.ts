import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { DataSource } from 'typeorm';
import { databaseOptions } from '../src/db/database-options';
import { createBaseline } from './helpers/baseline';
import { GreenhouseEntity } from '../src/db/entities/greenhouse.entity';
import { GreenhouseMembershipEntity } from '../src/db/entities/greenhouse-membership.entity';
import { ControllerEntity } from '../src/controllers/entities/controller.entity';
import { UserEntity } from '../src/users/entities/user.entity';
import { SensorEntity } from '../src/telemetry/entities/sensor.entity';
import { MeasurementEntity } from '../src/telemetry/entities/measurement.entity';
import { Role } from '../src/users/role.enum';
import { GreenhouseAccessService } from '../src/greenhouses/greenhouse-access.service';
import { ManualIrrigationService } from '../src/telemetry/manual-irrigation.service';
import { AutomaticIrrigationService } from '../src/telemetry/automatic-irrigation.service';
import {
  ReadingFeedService,
  type SensorReadingEvent,
} from '../src/telemetry/reading-feed.service';
import { TelemetryService } from '../src/telemetry/telemetry.service';
import { ControllerCredentialsService } from '../src/controllers/controller-credentials.service';
import type { MonitoringService } from '../src/telemetry/monitoring/monitoring.service';
import { IrrigationExecutionEntity } from '../src/greenhouses/entities/irrigation-execution.entity';
import { IrrigationConfigurationEntity } from '../src/greenhouses/entities/irrigation-configuration.entity';

/** Prueba el motor completo con PostgreSQL local aislado y transporte simulado; nunca acciona hardware. */
async function main() {
  const url = process.env.MIGRATION_TEST_DATABASE_URL;
  if (!url) throw new Error('Configure MIGRATION_TEST_DATABASE_URL.');
  const schema = `prueba_automatico_${randomBytes(8).toString('hex')}`;
  const options = databaseOptions(url);
  const source = new DataSource({
    ...options,
    schema,
    ssl: process.env.MIGRATION_TEST_SSL === 'false' ? false : options.ssl,
    logging: false,
  });
  await source.initialize();
  const runner = source.createQueryRunner();
  let automatic: AutomaticIrrigationService | undefined;
  const feed = new ReadingFeedService();
  try {
    await runner.startTransaction();
    await createBaseline(runner, schema);
    await runner.commitTransaction();
    await source.runMigrations();
    const user = await source.getRepository(UserEntity).save({
      name: 'Prueba',
      email: 'automatico@example.invalid',
      passwordHash: 'hash-ficticio',
    });
    const operator = await source.getRepository(UserEntity).save({
      name: 'Operador',
      email: 'operador@example.invalid',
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
    for (const [u, role] of [
      [user, Role.ADMIN],
      [operator, Role.OPERATOR],
    ] as const)
      await source
        .getRepository(GreenhouseMembershipEntity)
        .insert({ userId: u.databaseId, greenhouseId: house.id, role });
    const controller = await source
      .getRepository(ControllerEntity)
      .save({ greenhouseId: house.id, name: 'Prueba', active: true });
    const sensor = await source
      .getRepository(SensorEntity)
      .save({ controllerId: controller.id, type: 'HumedadSuelo', unit: '%' });
    const sent: Array<{ type: string; mode?: string }> = [];
    const interests = new Set<string>();
    let online = true;
    const monitoring = {
      sendManualPump: (
        _id: string,
        command?: { type: string; mode?: string },
      ) => {
        if (!online) return Promise.reject(new Error('Desconectado'));
        if (command) sent.push(command);
        return Promise.resolve();
      },
      subscribeReadings: (id: string) => {
        interests.add(id);
        return () => {
          interests.delete(id);
        };
      },
    } as unknown as MonitoringService;
    const access = new GreenhouseAccessService(source);
    const executions = new ManualIrrigationService(source, access, monitoring);
    await executions.onModuleInit();
    automatic = new AutomaticIrrigationService(
      source,
      access,
      monitoring,
      executions,
      feed,
    );
    await automatic.onApplicationBootstrap();
    const dto = { humidityThreshold: 20, durationMinutes: 1, enabled: false };
    assert.equal((await automatic.get(user.id, house.id)).configuration, null);
    await assert.rejects(automatic.configure(operator.id, house.id, dto));
    await assert.rejects(
      automatic.get('00000000-0000-0000-0000-000000000000', house.id),
    );
    const disabled = await automatic.configure(user.id, house.id, dto);
    const enabled = await automatic.configure(user.id, house.id, {
      ...dto,
      enabled: true,
    });
    assert.equal(enabled.configuration?.id, disabled.configuration?.id);
    assert.equal(enabled.operationMode, 'Automatico');
    assert.equal(
      await source
        .getRepository(IrrigationConfigurationEntity)
        .countBy({ greenhouseId: house.id }),
      1,
    );
    assert.equal(interests.size, 1);
    await automatic.get(operator.id, house.id);
    let sequence = 0;
    const sample = (value: number): SensorReadingEvent => ({
      greenhouseId: house.id,
      controllerId: controller.id,
      sensorId: sensor.id,
      type: 'HumedadSuelo',
      unit: '%',
      value,
      readingId: `prueba:${++sequence}`,
      measuredAt: new Date(Date.now() + sequence * 2).toISOString(),
    });
    assert.equal(
      await automatic.evaluate({
        ...sample(19),
        measuredAt: new Date(Date.now() - 61000).toISOString(),
      }),
      undefined,
    );
    assert.equal(
      await automatic.evaluate({ ...sample(19), measuredAt: null }),
      undefined,
    );
    assert.equal(
      await automatic.evaluate({
        ...sample(19),
        measuredAt: new Date(Date.now() + 10000).toISOString(),
      }),
      undefined,
    );
    assert.equal(
      await automatic.evaluate({ ...sample(19), type: 'Temperatura' }),
      undefined,
    );
    assert.equal(await automatic.evaluate(sample(20)), undefined);
    online = false;
    assert.equal(await automatic.evaluate(sample(19)), undefined);
    online = true;
    const low = sample(19);
    const first = await automatic.evaluate(low);
    assert.ok(first);
    assert.equal(first.mode, 'Automatico');
    assert.equal(first.userId, null);
    assert.equal(first.configurationId, enabled.configuration!.id);
    assert.equal(sent.at(-1)?.mode, 'Automatico');
    const count = sent.length;
    await automatic.evaluate(low);
    await automatic.evaluate(sample(30));
    await automatic.evaluate(sample(19));
    assert.equal(sent.length, count);
    await assert.rejects(automatic.configure(user.id, house.id, dto));
    assert.equal(
      (await automatic.operation(user.id, house.id, first.id, false)).status,
      'Solicitado',
    );
    await executions.handleEvent(controller.id, {
      type: 'irrigation.ack',
      action: 'start',
      requestId: first.requestId!,
      accepted: true,
    });
    await executions.handleEvent(controller.id, {
      type: 'irrigation.finished',
      requestId: first.requestId!,
      reason: 'finished',
    });
    assert.equal(
      (await automatic.operation(user.id, house.id, first.id, false)).status,
      'Finalizado',
    );
    assert.equal(await automatic.evaluate(sample(30)), undefined);
    assert.equal(
      (await automatic.get(user.id, house.id)).configuration!.armed,
      false,
    );
    // Simula el tiempo de recuperación sin esperar un minuto en la prueba.
    await source.getRepository(IrrigationExecutionEntity).update(first.id, {
      startedAt: () =>
        "timezone('UTC', clock_timestamp()) - interval '121 seconds'",
      endedAt: () =>
        "timezone('UTC', clock_timestamp()) - interval '61 seconds'",
    });
    assert.equal(await automatic.evaluate(sample(19)), undefined);
    await automatic.evaluate(sample(20));
    assert.equal(
      (await automatic.get(user.id, house.id)).configuration!.armed,
      true,
    );
    const parallel = await Promise.all([
      automatic.evaluate(sample(18)),
      automatic.evaluate(sample(17)),
    ]);
    const second = parallel.find(Boolean)!;
    assert.ok(second);
    assert.equal(parallel.filter(Boolean).length, 1);
    await automatic.operation(user.id, house.id, second.id, true);
    await executions.handleEvent(controller.id, {
      type: 'irrigation.ack',
      action: 'stop',
      requestId: second.requestId!,
      accepted: true,
    });
    assert.equal(
      (await automatic.operation(user.id, house.id, second.id, false)).status,
      'Cancelado',
    );
    const off = await automatic.configure(user.id, house.id, dto);
    assert.equal(off.operationMode, 'Manual');
    assert.equal(interests.size, 0);
    await automatic.evaluate(sample(19));
    const currentCount = await source
      .getRepository(IrrigationExecutionEntity)
      .countBy({ greenhouseId: house.id });
    assert.equal(currentCount, 2);
    // Restablece un disparador fresco para verificar la entrada HTTP real después del commit.
    await source.getRepository(IrrigationExecutionEntity).update(second.id, {
      startedAt: () =>
        "timezone('UTC', clock_timestamp()) - interval '121 seconds'",
      endedAt: () =>
        "timezone('UTC', clock_timestamp()) - interval '61 seconds'",
    });
    await automatic.configure(user.id, house.id, { ...dto, enabled: true });
    await automatic.evaluate(sample(30));
    const credentials = new ControllerCredentialsService(source);
    const issued = await credentials.issue(controller.id);
    const identity = await credentials.authenticate(issued.credential);
    const telemetry = new TelemetryService(credentials, feed);
    let delivered = 0;
    const subscription = feed.readings$.subscribe(() => {
      delivered++;
    });
    const httpReading = sample(19);
    const payload = {
      readings: [
        {
          sensorId: sensor.id,
          readingId: httpReading.readingId,
          value: 19,
          measuredAt: httpReading.measuredAt!,
        },
      ],
    };
    assert.equal((await telemetry.receive(identity, payload)).inserted, 1);
    for (let step = 0; step < 100; step++) {
      if (
        (await source
          .getRepository(IrrigationExecutionEntity)
          .countBy({ greenhouseId: house.id })) === 3
      )
        break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(
      await source
        .getRepository(IrrigationExecutionEntity)
        .countBy({ greenhouseId: house.id }),
      3,
    );
    assert.equal((await telemetry.receive(identity, payload)).duplicates, 1);
    assert.equal(delivered, 1);
    assert.equal(
      await source
        .getRepository(MeasurementEntity)
        .countBy({ sensorId: sensor.id }),
      1,
    );
    subscription.unsubscribe();
    automatic.onModuleDestroy();
    automatic = new AutomaticIrrigationService(
      source,
      access,
      monitoring,
      executions,
      feed,
    );
    await automatic.onApplicationBootstrap();
    assert.equal(
      (await automatic.get(user.id, house.id)).configuration!.armed,
      false,
    );
    assert.equal(await automatic.evaluate(sample(19)), undefined);
    console.log(
      'Automático: permisos, bloque único, modo, frescura, umbral, rearme, espera, concurrencia, historial, HTTP poscommit, duplicados y reinicio verificados.',
    );
  } finally {
    automatic?.onModuleDestroy();
    feed.onModuleDestroy();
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
    error instanceof Error ? error.message : 'Error de prueba automática.',
  );
  process.exitCode = 1;
});
