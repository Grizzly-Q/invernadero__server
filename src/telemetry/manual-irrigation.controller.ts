import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
} from '@nestjs/common';
import { IsInt, IsUUID, Max, Min } from 'class-validator';
import { ControllerScope } from '../auth/decorators/controller-scope.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { DatabaseIdPipe } from '../db/database-id';
import { Role } from '../users/role.enum';
import type { PublicUser } from '../users/user.types';
import { ManualIrrigationService } from './manual-irrigation.service';

/** Identidad idempotente del inicio y duración entera en minutos. */
export class ManualIrrigationDto {
  @IsUUID('4')
  requestId!: string;
  @IsInt()
  @Min(1)
  @Max(30)
  durationMinutes!: number;
}

/** Riego manual para administradores del invernadero propietario del controlador. */
@Controller('controllers')
@ControllerScope()
@Roles(Role.ADMIN)
export class ManualIrrigationController {
  constructor(private readonly manual: ManualIrrigationService) {}

  /** Acepta una solicitud; 202 no significa que la salida ya esté encendida. */
  @Post(':id/irrigation/manual')
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  start(
    @CurrentUser() user: PublicUser,
    @Param('id', DatabaseIdPipe) id: string,
    @Body() dto: ManualIrrigationDto,
  ) {
    return this.manual.start(user.id, id, dto.requestId, dto.durationMinutes);
  }

  /** Devuelve el estado persistido de la operación solicitada. */
  @Get(':id/irrigation/manual/:executionId')
  @Header('Cache-Control', 'no-store')
  status(
    @CurrentUser() user: PublicUser,
    @Param('id', DatabaseIdPipe) id: string,
    @Param('executionId', DatabaseIdPipe) executionId: string,
  ) {
    return this.manual.status(user.id, id, executionId);
  }

  /** Solicita parada; la finalización depende de la confirmación del equipo. */
  @Post(':id/irrigation/manual/:executionId/stop')
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  stop(
    @CurrentUser() user: PublicUser,
    @Param('id', DatabaseIdPipe) id: string,
    @Param('executionId', DatabaseIdPipe) executionId: string,
  ) {
    return this.manual.stop(user.id, id, executionId);
  }
}
