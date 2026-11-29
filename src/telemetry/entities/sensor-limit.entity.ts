import { Check, Column, Entity, PrimaryColumn } from 'typeorm';

/** Límites opcionales de un sensor, representados como cadenas decimales. */
@Entity({ name: 'LimiteSensor' })
@Check(
  'CK_LimiteSensor_Alguno',
  '"limiteMinimo" IS NOT NULL OR "limiteMaximo" IS NOT NULL',
)
@Check(
  'CK_LimiteSensor_Orden',
  '"limiteMinimo" IS NULL OR "limiteMaximo" IS NULL OR "limiteMinimo" <= "limiteMaximo"',
)
export class SensorLimitEntity {
  @PrimaryColumn({
    name: 'idSensor_LimiteSensor',
    type: 'bigint',
    primaryKeyConstraintName: 'LimiteSensor_pkey',
  })
  sensorId!: string;

  @Column({
    name: 'limiteMinimo',
    type: 'numeric',
    precision: 7,
    scale: 2,
    nullable: true,
  })
  minimum!: string | null;

  @Column({
    name: 'limiteMaximo',
    type: 'numeric',
    precision: 7,
    scale: 2,
    nullable: true,
  })
  maximum!: string | null;
}
