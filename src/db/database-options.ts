import { UserEntity } from '../users/entities/user.entity';
import { join } from 'node:path';
import type { DataSourceOptions } from 'typeorm';
import { ControllerEntity } from '../controllers/entities/controller.entity';
import { ControllerCredentialEntity } from '../controllers/entities/controller-credential.entity';
import { UserSessionEntity } from '../auth/entities/user-session.entity';
import { SensorEntity } from '../telemetry/entities/sensor.entity';
import { MeasurementEntity } from '../telemetry/entities/measurement.entity';
import { NotificationEntity } from '../notifications/entities/notification.entity';
import { SensorLimitEntity } from '../notifications/entities/sensor-limit.entity';
import { GreenhouseEntity } from './entities/greenhouse.entity';
import { GreenhouseMembershipEntity } from './entities/greenhouse-membership.entity';
import { SensorLimitEntity } from '../telemetry/entities/sensor-limit.entity';
import { NotificationEntity } from '../telemetry/entities/notification.entity';
import { IrrigationConfigurationEntity } from '../greenhouses/entities/irrigation-configuration.entity';
import { IrrigationExecutionEntity } from '../greenhouses/entities/irrigation-execution.entity';
import { IrrigationScheduleEntity } from '../greenhouses/entities/irrigation-schedule.entity';

/**
 * Comparte el modelo y las migraciones entre Nest y la CLI sin abrir conexiones.
 * @param url Cadena PostgreSQL; nunca debe registrarse en logs.
 * @returns Opciones sin sincronización ni ejecución automática de migraciones.
 */
export function databaseOptions(
  url: string,
): Extract<DataSourceOptions, { type: 'postgres' }> {
  return {
    type: 'postgres',
    url,
    schema: 'public',
    entities: [
      GreenhouseEntity,
      ControllerEntity,
      ControllerCredentialEntity,
      UserSessionEntity,
      UserEntity,
      SensorEntity,
      MeasurementEntity,
      IrrigationConfigurationEntity,
      IrrigationExecutionEntity,
      IrrigationScheduleEntity,
      GreenhouseMembershipEntity,
      SensorLimitEntity,
      NotificationEntity,
    ],
    migrations: [join(__dirname, 'migrations', '*{.js,.ts}')],
    migrationsTableName: 'typeorm_migrations',
    migrationsTransactionMode: 'all',
    migrationsRun: false,
    synchronize: false,
    poolSize: 3,
    connectTimeoutMS: 10000,
    // Conserva la configuración existente; la validación del certificado sigue pendiente.
    ssl: { rejectUnauthorized: false },
  };
}
