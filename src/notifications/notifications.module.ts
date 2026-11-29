import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GreenhousesModule } from '../greenhouses/greenhouses.module';
import { TelemetryModule } from '../telemetry/telemetry.module';
import { NotificationEntity } from './entities/notification.entity';
import { SensorLimitEntity } from './entities/sensor-limit.entity';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

/**
 * Agrupa la evaluación de umbrales, la persistencia en Notificacion y LimiteSensor,
 * y las rutas/eventos hacia el frontend.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([NotificationEntity, SensorLimitEntity]),
    GreenhousesModule,
    TelemetryModule,
  ],
  controllers: [NotificationsController],
  providers: [NotificationsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
