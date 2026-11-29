import type { MigrationInterface, QueryRunner } from 'typeorm';
import { migrationSchema } from '../migration-schema';

/** Conserva el rearme y la última muestra procesada del riego por humedad entre reinicios. */
export class EstadoRiegoAutomatico1792771200014 implements MigrationInterface {
  /** No activa configuraciones ni cambia umbrales, modos o duraciones existentes. */
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE ${migrationSchema(runner)}."ConfiguracionRiego"
      ADD COLUMN "rearmada_ConfiguracionRiego" boolean NOT NULL DEFAULT true,
      ADD COLUMN "ultimaMuestra_ConfiguracionRiego" timestamptz`);
  }

  /** Rechaza la reversión si ya se utilizó el motor para no perder su protección contra repeticiones. */
  async down(runner: QueryRunner): Promise<void> {
    const s = migrationSchema(runner);
    const rows = (await runner.query(
      `SELECT 1 FROM ${s}."ConfiguracionRiego" WHERE "ultimaMuestra_ConfiguracionRiego" IS NOT NULL OR NOT "rearmada_ConfiguracionRiego" LIMIT 1`,
    )) as unknown[];
    if (rows.length)
      throw new Error(
        'El motor automático ya procesó lecturas; no se puede perder su estado.',
      );
    await runner.query(
      `ALTER TABLE ${s}."ConfiguracionRiego" DROP COLUMN "rearmada_ConfiguracionRiego", DROP COLUMN "ultimaMuestra_ConfiguracionRiego"`,
    );
  }
}
