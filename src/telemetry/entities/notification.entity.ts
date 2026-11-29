import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** Notificación persistida de sensor; las fechas históricas no tienen zona horaria. */
@Entity({ name: 'Notificacion' })
export class NotificationEntity {
  @PrimaryGeneratedColumn('identity', {
    name: 'idNotificacion',
    type: 'bigint',
    generatedIdentity: 'BY DEFAULT',
    primaryKeyConstraintName: 'Notificacion_pkey',
  })
  id!: string;

  @Column({ name: 'idSensor_Notificacion', type: 'bigint' })
  sensorId!: string;

  @Column({ name: 'idUsuarioAtencion', type: 'bigint', nullable: true })
  attendedByUserId!: string | null;

  @Column({ name: 'idUsuarioResolucion', type: 'bigint', nullable: true })
  resolvedByUserId!: string | null;

  @Column({ name: 'tipoNotificacion', type: 'varchar', length: 50 })
  type!: string;

  @Column({ name: 'valorDetectado', type: 'numeric', precision: 7, scale: 2 })
  detectedValue!: string;

  @Column({
    name: 'fechaHoraGeneracion',
    type: 'timestamp without time zone',
    default: () => 'CURRENT_TIMESTAMP',
  })
  createdAt!: Date;

  @Column({
    name: 'estado_Notificacion',
    type: 'varchar',
    length: 15,
    default: 'Pendiente',
  })
  status!: 'Pendiente' | 'Atendida' | 'Resuelta';

  @Column({
    name: 'fechaHoraAtencion',
    type: 'timestamp without time zone',
    nullable: true,
  })
  attendedAt!: Date | null;

  @Column({
    name: 'fechaHoraResolucion',
    type: 'timestamp without time zone',
    nullable: true,
  })
  resolvedAt!: Date | null;
}
