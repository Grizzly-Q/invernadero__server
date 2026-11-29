import {
  IsIn,
  IsNumber,
  IsOptional,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import { IsDatabaseId } from '../db/database-id';
import type { NotificationStatus } from './entities/notification.entity';

/** Filtros opcionales para consultar el historial de notificaciones del usuario. */
export class NotificationListQueryDto {
  /** Filtra alertas pertenecientes a un invernadero específico del usuario. */
  @IsOptional()
  @IsDatabaseId()
  greenhouseId?: string;

  /** Filtra por estado del flujo de atención. */
  @IsOptional()
  @IsIn(['Pendiente', 'Atendida', 'Resuelta'])
  status?: NotificationStatus;

  /** Cursor descendente de paginación basado en idNotificacion. */
  @IsOptional()
  @IsDatabaseId()
  beforeId?: string;
}

/**
 * Carga útil para configurar o actualizar los límites de alerta de un sensor.
 * Permite omitir o enviar null en uno de los extremos, siempre que quede al menos uno definido.
 */
export class UpsertSensorLimitDto {
  /** Umbral inferior permitido (hasta dos decimales, acorde con numeric(7,2)). */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsNumber({ allowInfinity: false, allowNaN: false, maxDecimalPlaces: 2 })
  @Min(-273.15)
  @Max(99999.99)
  minLimit?: number | null;

  /** Umbral superior permitido (hasta dos decimales, acorde con numeric(7,2)). */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsNumber({ allowInfinity: false, allowNaN: false, maxDecimalPlaces: 2 })
  @Min(-273.15)
  @Max(99999.99)
  maxLimit?: number | null;
}
