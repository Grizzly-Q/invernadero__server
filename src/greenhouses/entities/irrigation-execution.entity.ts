import { Check, Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** Ejecución histórica; las fechas existentes no conservan zona horaria. */
@Entity({ name: 'EjecucionRiego' })
@Index('IX_EjecucionRiego_Invernadero_Fecha', { synchronize: false })
@Index('IX_EjecucionRiego_Configuracion', { synchronize: false })
@Index('IX_EjecucionRiego_Usuario', { synchronize: false })
@Index('UQ_EjecucionRiego_EnEjecucion', { synchronize: false })
@Check(
  'CK_EjecucionRiego_Duracion',
  '"duracionProgramada" IS NULL OR "duracionProgramada" > 0',
)
@Check('CK_EjecucionRiego_Modo', `"modoEjecucion" IN ('Manual', 'Automatico')`)
@Check(
  'CK_EjecucionRiego_Estado',
  `"estadoRiego" IN ('EnEjecucion', 'Finalizado', 'Cancelado')`,
)
@Check(
  'CK_EjecucionRiego_Fechas',
  `("estadoRiego" = 'EnEjecucion' AND "fechaHoraFin" IS NULL) OR ("estadoRiego" IN ('Finalizado', 'Cancelado') AND "fechaHoraFin" IS NOT NULL AND "fechaHoraFin" >= "fechaHoraInicio")`,
)
@Check(
  'CK_EjecucionRiego_Origen',
  `("modoEjecucion" = 'Manual' AND "idUsuario_EjecucionRiego" IS NOT NULL AND "idConfiguracionRiego_EjecucionRiego" IS NULL) OR ("modoEjecucion" = 'Automatico' AND "idUsuario_EjecucionRiego" IS NULL AND "idConfiguracionRiego_EjecucionRiego" IS NOT NULL)`,
)
export class IrrigationExecutionEntity {
  @PrimaryGeneratedColumn('identity', {
    name: 'idEjecucionRiego',
    type: 'bigint',
    generatedIdentity: 'BY DEFAULT',
    primaryKeyConstraintName: 'EjecucionRiego_pkey',
  })
  id!: string;

  @Column({ name: 'idInvernadero_EjecucionRiego', type: 'bigint' })
  greenhouseId!: string;

  @Column({ name: 'idUsuario_EjecucionRiego', type: 'bigint', nullable: true })
  userId!: string | null;

  @Column({
    name: 'idConfiguracionRiego_EjecucionRiego',
    type: 'bigint',
    nullable: true,
  })
  configurationId!: string | null;

  @Column({
    name: 'fechaHoraInicio',
    type: 'timestamp without time zone',
    default: () => 'CURRENT_TIMESTAMP',
  })
  startedAt!: Date;

  @Column({
    name: 'fechaHoraFin',
    type: 'timestamp without time zone',
    nullable: true,
  })
  endedAt!: Date | null;

  /** Duración prevista en la unidad definida por quien registre la ejecución. */
  @Column({ name: 'duracionProgramada', type: 'integer', nullable: true })
  scheduledDuration!: number | null;

  @Column({ name: 'modoEjecucion', type: 'varchar', length: 15 })
  mode!: 'Manual' | 'Automatico';

  @Column({
    name: 'estadoRiego',
    type: 'varchar',
    length: 15,
    default: 'EnEjecucion',
  })
  status!: 'EnEjecucion' | 'Finalizado' | 'Cancelado';
}
