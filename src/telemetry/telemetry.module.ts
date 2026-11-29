import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ControllersModule } from '../controllers/controllers.module';
import { GreenhousesModule } from '../greenhouses/greenhouses.module';
import { MonitoringAccessService } from './monitoring/monitoring-access.service';
import { MonitoringService } from './monitoring/monitoring.service';
import { MonitoringTransport } from './monitoring/monitoring.transport';
import { TelemetryController } from './telemetry.controller';
import { TelemetryService } from './telemetry.service';
import { HistoryController } from './history.controller';
import { HistoryService } from './history.service';
import { PumpController } from './pump.controller';

/** Agrupa historial, monitoreo y prueba manual de bomba con sus respectivas autorizaciones. */
@Module({
  imports: [AuthModule, ControllersModule, GreenhousesModule],
  controllers: [TelemetryController, HistoryController, PumpController],
  providers: [
    TelemetryService,
    HistoryService,
    MonitoringAccessService,
    MonitoringService,
    MonitoringTransport,
  ],
  exports: [MonitoringService, TelemetryService],
})
export class TelemetryModule {}
