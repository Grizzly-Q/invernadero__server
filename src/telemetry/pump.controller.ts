import { Controller, Header, HttpCode, Param, Post } from '@nestjs/common';
import { ControllerScope } from '../auth/decorators/controller-scope.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { DatabaseIdPipe } from '../db/database-id';
import { Role } from '../users/role.enum';
import { MonitoringService } from './monitoring/monitoring.service';
import { ManualIrrigationService } from './manual-irrigation.service';

/** Pruebas manuales de salida; exige sesión humana ADMIN del invernadero del controlador. */
@Controller('controllers')
@ControllerScope()
@Roles(Role.ADMIN)
export class PumpController {
  constructor(
    private readonly monitoring: MonitoringService,
    private readonly manual: ManualIrrigationService,
  ) {}

  /** Acciona la salida durante tres segundos; 409 si se rechaza, 503 sin equipo y 504 sin confirmación. */
  @Post(':id/pump/test')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async test(@Param('id', DatabaseIdPipe) id: string) {
    await this.manual.assertNoOpen(id);
    return this.monitoring.pumpCommand(id, false);
  }

  /** Solicita el apagado inmediato y espera confirmación del ESP32, sin reintentos automáticos. */
  @Post(':id/pump/stop')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  stop(@Param('id', DatabaseIdPipe) id: string) {
    return this.monitoring.pumpCommand(id, true);
  }
}
