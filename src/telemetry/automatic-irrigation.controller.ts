import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { IsBoolean, IsInt, IsNumber, Max, Min } from 'class-validator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { PublicUser } from '../users/user.types';
import { DatabaseIdPipe } from '../db/database-id';
import { AutomaticIrrigationService } from './automatic-irrigation.service';

/** Bloque único de configuración por invernadero; no acepta horarios ni intervalos. */
export class AutomaticIrrigationDto {
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  humidityThreshold!: number;
  @IsInt()
  @Min(1)
  @Max(30)
  durationMinutes!: number;
  @IsBoolean()
  enabled!: boolean;
}

/** Configuración humana; el servicio comprueba pertenencia y rol en PostgreSQL. */
@Controller('greenhouses')
export class AutomaticIrrigationController {
  constructor(private readonly automatic: AutomaticIrrigationService) {}

  /** ADMIN y OPERATOR consultan el bloque; null indica que todavía no se configuró. */
  @Get(':id/irrigation/automatic')
  @Header('Cache-Control', 'no-store')
  get(
    @CurrentUser() user: PublicUser,
    @Param('id', DatabaseIdPipe) id: string,
  ) {
    return this.automatic.get(user.id, id);
  }

  /** ADMIN crea o edita siempre el mismo bloque y sincroniza el modo del invernadero. */
  @Put(':id/irrigation/automatic')
  @Header('Cache-Control', 'no-store')
  put(
    @CurrentUser() user: PublicUser,
    @Param('id', DatabaseIdPipe) id: string,
    @Body() dto: AutomaticIrrigationDto,
  ) {
    return this.automatic.configure(user.id, id, dto);
  }

  /** Consulta de una ejecución automática, sin enviar órdenes. */
  @Get(':id/irrigation/automatic/executions/:executionId')
  @Header('Cache-Control', 'no-store')
  status(
    @CurrentUser() user: PublicUser,
    @Param('id', DatabaseIdPipe) id: string,
    @Param('executionId', DatabaseIdPipe) executionId: string,
  ) {
    return this.automatic.operation(user.id, id, executionId, false);
  }

  /** ADMIN solicita parada y espera confirmación asíncrona del equipo. */
  @Post(':id/irrigation/automatic/executions/:executionId/stop')
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  stop(
    @CurrentUser() user: PublicUser,
    @Param('id', DatabaseIdPipe) id: string,
    @Param('executionId', DatabaseIdPipe) executionId: string,
  ) {
    return this.automatic.operation(user.id, id, executionId, true);
  }
}
