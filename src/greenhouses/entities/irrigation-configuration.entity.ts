import {
  Check,
  Column,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';

/** Configuración de riego por humedad, intervalo u horario. */
@Entity({ name: 'ConfiguracionRiego' })
@Unique('UQ_ConfiguracionRiego_Id_Invernadero', ['id', 'greenhouseId'])
@Index('IX_ConfiguracionRiego_Invernadero', ['greenhouseId'])
@Index('UQ_ConfiguracionRiego_Activa', ['greenhouseId'], {
  unique: true,
  where: 'activa',
})
@Check(
  'CK_ConfiguracionRiego_Humedad',
  '"humedadActivacion" >= 0 AND "humedadActivacion" <= 100',
)
@Check('CK_ConfiguracionRiego_Duracion', '"duracionRiego" > 0')
@Check(
  'CK_ConfiguracionRiego_Tipo',
  `"tipoProgramacion" IN ('Intervalo', 'Horario', 'Humedad')`,
)
@Check(
  'CK_ConfiguracionRiego_Intervalo',
  `("tipoProgramacion" = 'Intervalo' AND "intervaloTiempo" IS NOT NULL AND "intervaloTiempo" > 0) OR ("tipoProgramacion" IN ('Horario', 'Humedad') AND "intervaloTiempo" IS NULL)`,
)
export class IrrigationConfigurationEntity {
  @PrimaryGeneratedColumn('identity', {
    name: 'idConfiguracionRiego_ConfiguracionRiego',
    type: 'bigint',
    generatedIdentity: 'BY DEFAULT',
    primaryKeyConstraintName: 'ConfiguracionRiego_pkey',
  })
  id!: string;

  @Column({ name: 'idInvernadero_ConfiguracionRiego', type: 'bigint' })
  greenhouseId!: string;

  @Column({ name: 'nombre_ConfiguracionRiego', type: 'varchar', length: 100 })
  name!: string;

  /** PostgreSQL devuelve el porcentaje decimal como cadena para preservar precisión. */
  @Column({
    name: 'humedadActivacion',
    type: 'numeric',
    precision: 5,
    scale: 2,
  })
  humidityThreshold!: string;

  @Column({ name: 'tipoProgramacion', type: 'varchar', length: 15 })
  scheduleType!: 'Intervalo' | 'Horario' | 'Humedad';

  @Column({ name: 'activa', type: 'boolean', default: false })
  active!: boolean;

  /** Minutos en configuraciones Humedad de esta versión; se conserva la unidad histórica en otros tipos. */
  @Column({ name: 'duracionRiego', type: 'integer' })
  duration!: number;

  /** Solo se admite un intervalo positivo para el tipo Intervalo; su unidad no está definida. */
  @Column({ name: 'intervaloTiempo', type: 'integer', nullable: true })
  interval!: number | null;

  /** Solo una recuperación de humedad posterior al riego vuelve a armar el disparador. */
  @Column({
    name: 'rearmada_ConfiguracionRiego',
    type: 'boolean',
    default: true,
  })
  armed!: boolean;

  /** Marca de tiempo medida de la última lectura procesada; permite descartar muestras repetidas o atrasadas. */
  @Column({
    name: 'ultimaMuestra_ConfiguracionRiego',
    type: 'timestamptz',
    nullable: true,
  })
  lastReadingAt!: Date | null;
}
