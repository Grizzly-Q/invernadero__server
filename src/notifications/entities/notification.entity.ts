import {
  Check,
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import type { Relation } from 'typeorm';
import { SensorEntity } from '../../telemetry/entities/sensor.entity';

/** Estados permitidos por la restricción CK_Notificacion_Estado en PostgreSQL. */
export type NotificationStatus = 'Pendiente' | 'Atendida' | 'Resuelta';

/**
 * Registro persistente de alertas generadas cuando un sensor supera sus límites.
 * Mapea la tabla existente "Notificacion" respetando sus restricciones de transición y fechas.
 */
@Entity({ name: 'Notificacion' })
@Check(
  'CK_Notificacion_Estado',
  `"estado_Notificacion" IN ('Pendiente', 'Atendida', 'Resuelta')`,
)
export class NotificationEntity {
  /** Identificador autoincremental bigint serializado como texto para no perder precisión. */
  @PrimaryGeneratedColumn('identity', {
    name: 'idNotificacion',
    type: 'bigint',
    generatedIdentity: 'BY DEFAULT',
    primaryKeyConstraintName: 'Notificacion_pkey',
  })
  id!: string;

  /** Sensor que originó la notificación; define indirectamente controlador e invernadero. */
  @Column({ name: 'idSensor_Notificacion', type: 'bigint' })
  sensorId!: string;

  @ManyToOne(() => SensorEntity, {
    nullable: false,
    onDelete: 'NO ACTION',
    onUpdate: 'NO ACTION',
  })
  @JoinColumn({
    name: 'idSensor_Notificacion',
    foreignKeyConstraintName: 'Notificacion_idSensor_Notificacion_fkey',
  })
  sensor!: Relation<SensorEntity>;

  /** Clave numérica bigint del Usuario que marcó la alerta como atendida. */
  @Column({ name: 'idUsuarioAtencion', type: 'bigint', nullable: true })
  attendedByUserId!: string | null;

  /** Clave numérica bigint del Usuario que cerró la alerta como resuelta. */
  @Column({ name: 'idUsuarioResolucion', type: 'bigint', nullable: true })
  resolvedByUserId!: string | null;

  /** Clasificación de la alerta: BajoLimiteMinimo o SobreLimiteMaximo. */
  @Column({ name: 'tipoNotificacion', type: 'varchar', length: 50 })
  type!: string;

  /** Valor exacto de la lectura que disparó la notificación. */
  @Column({ name: 'valorDetectado', type: 'numeric', precision: 7, scale: 2 })
  detectedValue!: string;

  /** Marca temporal generada por PostgreSQL al crear la alerta. */
  @Column({
    name: 'fechaHoraGeneracion',
    type: 'timestamp without time zone',
    default: () => 'CURRENT_TIMESTAMP',
  })
  generatedAt!: Date;

  /** Estado actual dentro del flujo Pendiente -> Atendida -> Resuelta. */
  @Column({
    name: 'estado_Notificacion',
    type: 'varchar',
    length: 15,
    default: 'Pendiente',
  })
  status!: NotificationStatus;

  /** Fecha en que un miembro del invernadero atendió la alerta. */
  @Column({
    name: 'fechaHoraAtencion',
    type: 'timestamp without time zone',
    nullable: true,
  })
  attendedAt!: Date | null;

  /** Fecha en que un miembro del invernadero resolvió la alerta. */
  @Column({
    name: 'fechaHoraResolucion',
    type: 'timestamp without time zone',
    nullable: true,
  })
  resolvedAt!: Date | null;
}
