import {
  Check,
  Column,
  Entity,
  JoinColumn,
  OneToOne,
  PrimaryColumn,
} from 'typeorm';
import type { Relation } from 'typeorm';
import { SensorEntity } from '../../telemetry/entities/sensor.entity';

/**
 * Umbrales configurables por sensor para evaluar alertas automáticas.
 * Mapea la tabla existente "LimiteSensor" conservando sus restricciones CHECK.
 */
@Entity({ name: 'LimiteSensor' })
@Check(
  'CK_LimiteSensor_Alguno',
  `"limiteMinimo" IS NOT NULL OR "limiteMaximo" IS NOT NULL`,
)
@Check(
  'CK_LimiteSensor_Orden',
  `"limiteMinimo" IS NULL OR "limiteMaximo" IS NULL OR "limiteMinimo" <= "limiteMaximo"`,
)
export class SensorLimitEntity {
  /** Clave primaria y foránea 1:1 hacia el sensor monitoreado. */
  @PrimaryColumn({ name: 'idSensor_LimiteSensor', type: 'bigint' })
  sensorId!: string;

  @OneToOne(() => SensorEntity, {
    nullable: false,
    onDelete: 'NO ACTION',
    onUpdate: 'NO ACTION',
  })
  @JoinColumn({
    name: 'idSensor_LimiteSensor',
    foreignKeyConstraintName: 'LimiteSensor_idSensor_LimiteSensor_fkey',
  })
  sensor!: Relation<SensorEntity>;

  /** Límite inferior opcional; si la lectura cae por debajo se genera alerta. */
  @Column({
    name: 'limiteMinimo',
    type: 'numeric',
    precision: 7,
    scale: 2,
    nullable: true,
  })
  minLimit!: string | null;

  /** Límite superior opcional; si la lectura lo supera se genera alerta. */
  @Column({
    name: 'limiteMaximo',
    type: 'numeric',
    precision: 7,
    scale: 2,
    nullable: true,
  })
  maxLimit!: string | null;
}
