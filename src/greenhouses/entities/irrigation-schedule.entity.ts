import { Column, Entity, PrimaryColumn } from 'typeorm';

/** Hora asociada a una configuración; la clave compuesta impide repetirla. */
@Entity({ name: 'HorarioRiego' })
export class IrrigationScheduleEntity {
  @PrimaryColumn({
    name: 'idConfiguracionRiego_HorarioRiego',
    type: 'bigint',
    primaryKeyConstraintName: 'PK_HorarioRiego',
  })
  configurationId!: string;

  /** Hora de calendario sin zona horaria. */
  @PrimaryColumn({
    name: 'hora',
    type: 'time without time zone',
    primaryKeyConstraintName: 'PK_HorarioRiego',
  })
  time!: string;
}
