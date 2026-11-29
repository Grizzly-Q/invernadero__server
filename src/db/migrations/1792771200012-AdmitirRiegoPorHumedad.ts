import type { MigrationInterface, QueryRunner } from 'typeorm';
import { migrationSchema } from '../migration-schema';

/** Admite una configuración activada por humedad sin alterar las programaciones existentes. */
export class AdmitirRiegoPorHumedad1792771200012 implements MigrationInterface {
  /** Agrega el tipo Humedad, que no utiliza intervalo de programación. */
  async up(runner: QueryRunner): Promise<void> {
    const schema = migrationSchema(runner);
    await runner.query(`ALTER TABLE ${schema}."ConfiguracionRiego"
      DROP CONSTRAINT "CK_ConfiguracionRiego_Tipo",
      DROP CONSTRAINT "CK_ConfiguracionRiego_Intervalo",
      ADD CONSTRAINT "CK_ConfiguracionRiego_Tipo" CHECK ("tipoProgramacion" IN ('Intervalo', 'Horario', 'Humedad')),
      ADD CONSTRAINT "CK_ConfiguracionRiego_Intervalo" CHECK (("tipoProgramacion" = 'Intervalo' AND "intervaloTiempo" IS NOT NULL AND "intervaloTiempo" > 0) OR ("tipoProgramacion" IN ('Horario', 'Humedad') AND "intervaloTiempo" IS NULL))`);
  }

  /** Rechaza la reversión si existen configuraciones Humedad, sin modificarlas ni eliminarlas. */
  async down(runner: QueryRunner): Promise<void> {
    const schema = migrationSchema(runner);
    await runner.query(`ALTER TABLE ${schema}."ConfiguracionRiego"
      DROP CONSTRAINT "CK_ConfiguracionRiego_Tipo",
      DROP CONSTRAINT "CK_ConfiguracionRiego_Intervalo",
      ADD CONSTRAINT "CK_ConfiguracionRiego_Tipo" CHECK ("tipoProgramacion" IN ('Intervalo', 'Horario')),
      ADD CONSTRAINT "CK_ConfiguracionRiego_Intervalo" CHECK (("tipoProgramacion" = 'Intervalo' AND "intervaloTiempo" IS NOT NULL AND "intervaloTiempo" > 0) OR ("tipoProgramacion" = 'Horario' AND "intervaloTiempo" IS NULL))`);
  }
}
