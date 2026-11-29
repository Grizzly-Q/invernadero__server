import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Patch,
  Put,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { DatabaseIdPipe } from '../db/database-id';
import type { PublicUser } from '../users/user.types';
import {
  NotificationListQueryDto,
  UpsertSensorLimitDto,
} from './notifications.dto';
import { NotificationsService } from './notifications.service';

/**
 * Endpoints humanos (JWT Bearer) para consultar y gestionar notificaciones y
 * configurar los límites de alerta por sensor en cada invernadero.
 */
@Controller()
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  /** GET /notifications: lista alertas de los invernaderos donde el usuario es miembro. */
  @Get('notifications')
  @Header('Cache-Control', 'no-store')
  list(
    @CurrentUser() user: PublicUser,
    @Query() query: NotificationListQueryDto,
  ) {
    return this.notifications.list(user.id, query);
  }

  /** GET /notifications/:id: obtiene el detalle de una alerta autorizada. */
  @Get('notifications/:id')
  @Header('Cache-Control', 'no-store')
  get(
    @CurrentUser() user: PublicUser,
    @Param('id', DatabaseIdPipe) id: string,
  ) {
    return this.notifications.get(user.id, id);
  }

  /** PATCH /notifications/:id/attend: marca una alerta Pendiente como Atendida. */
  @Patch('notifications/:id/attend')
  @Header('Cache-Control', 'no-store')
  attend(
    @CurrentUser() user: PublicUser,
    @Param('id', DatabaseIdPipe) id: string,
  ) {
    return this.notifications.attend(user.id, id);
  }

  /** PATCH /notifications/:id/resolve: marca una alerta como Resuelta. */
  @Patch('notifications/:id/resolve')
  @Header('Cache-Control', 'no-store')
  resolve(
    @CurrentUser() user: PublicUser,
    @Param('id', DatabaseIdPipe) id: string,
  ) {
    return this.notifications.resolve(user.id, id);
  }

  /** GET /greenhouses/:id/alert-limits: lista sensores del invernadero con sus límites configurados. */
  @Get('greenhouses/:id/alert-limits')
  @Header('Cache-Control', 'no-store')
  listLimits(
    @CurrentUser() user: PublicUser,
    @Param('id', DatabaseIdPipe) id: string,
  ) {
    return this.notifications.listLimits(user.id, id);
  }

  /** PUT /sensors/:sensorId/alert-limit: crea o actualiza los límites de alerta de un sensor (solo ADMIN). */
  @Put('sensors/:sensorId/alert-limit')
  @Header('Cache-Control', 'no-store')
  upsertLimit(
    @CurrentUser() user: PublicUser,
    @Param('sensorId', DatabaseIdPipe) sensorId: string,
    @Body() dto: UpsertSensorLimitDto,
  ) {
    return this.notifications.upsertLimit(user.id, sensorId, dto);
  }

  /** DELETE /sensors/:sensorId/alert-limit: desactiva las alertas automáticas de un sensor (solo ADMIN). */
  @Delete('sensors/:sensorId/alert-limit')
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  async removeLimit(
    @CurrentUser() user: PublicUser,
    @Param('sensorId', DatabaseIdPipe) sensorId: string,
  ): Promise<void> {
    await this.notifications.removeLimit(user.id, sensorId);
  }
}
