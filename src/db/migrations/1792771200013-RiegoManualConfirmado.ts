import type { MigrationInterface, QueryRunner } from 'typeorm';
import { migrationSchema } from '../migration-schema';

/** Distingue solicitudes, incertidumbre y rechazo sin inventar ejecuciones confirmadas. */
export class RiegoManualConfirmado1792771200013 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    const s = migrationSchema(runner);
    await runner.query(`ALTER TABLE ${s}."EjecucionRiego"
      ADD COLUMN "requestId_EjecucionRiego" uuid UNIQUE,
      DROP CONSTRAINT "CK_EjecucionRiego_Estado",
      DROP CONSTRAINT "CK_EjecucionRiego_Fechas",
      ADD CONSTRAINT "CK_EjecucionRiego_Estado" CHECK ("estadoRiego" IN ('Solicitado','EnEjecucion','Desconocido','Rechazado','Finalizado','Cancelado')),
      ADD CONSTRAINT "CK_EjecucionRiego_Fechas" CHECK (("estadoRiego" IN ('Solicitado','EnEjecucion','Desconocido') AND "fechaHoraFin" IS NULL) OR ("estadoRiego" IN ('Rechazado','Finalizado','Cancelado') AND "fechaHoraFin" IS NOT NULL AND "fechaHoraFin" >= "fechaHoraInicio"))`);
    await runner.query(`DROP INDEX ${s}."UQ_EjecucionRiego_EnEjecucion"`);
    await runner.query(
      `CREATE UNIQUE INDEX "UQ_EjecucionRiego_EnEjecucion" ON ${s}."EjecucionRiego" ("idInvernadero_EjecucionRiego") WHERE "estadoRiego" IN ('Solicitado','EnEjecucion','Desconocido')`,
    );
  }

  /** Impide perder la correlación manual o estados que el esquema anterior no representa. */
  async down(runner: QueryRunner): Promise<void> {
    const s = migrationSchema(runner);
    const rows = (await runner.query(
      `SELECT COUNT(*)::text AS count FROM ${s}."EjecucionRiego" WHERE "requestId_EjecucionRiego" IS NOT NULL OR "estadoRiego" IN ('Solicitado','Desconocido','Rechazado')`,
    )) as Array<{ count: string }>;
    if (rows[0].count !== '0')
      throw new Error(
        'Hay operaciones manuales; no se puede revertir sin perder su correlación.',
      );
    await runner.query(`DROP INDEX ${s}."UQ_EjecucionRiego_EnEjecucion"`);
    await runner.query(`ALTER TABLE ${s}."EjecucionRiego" DROP COLUMN "requestId_EjecucionRiego", DROP CONSTRAINT "CK_EjecucionRiego_Estado", DROP CONSTRAINT "CK_EjecucionRiego_Fechas",
      ADD CONSTRAINT "CK_EjecucionRiego_Estado" CHECK ("estadoRiego" IN ('EnEjecucion','Finalizado','Cancelado')),
      ADD CONSTRAINT "CK_EjecucionRiego_Fechas" CHECK (("estadoRiego" = 'EnEjecucion' AND "fechaHoraFin" IS NULL) OR ("estadoRiego" IN ('Finalizado','Cancelado') AND "fechaHoraFin" IS NOT NULL AND "fechaHoraFin" >= "fechaHoraInicio"))`);
    await runner.query(
      `CREATE UNIQUE INDEX "UQ_EjecucionRiego_EnEjecucion" ON ${s}."EjecucionRiego" ("idInvernadero_EjecucionRiego") WHERE "estadoRiego" = 'EnEjecucion'`,
    );
  }
}
