import { ForbiddenException, Injectable } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { Role } from '../users/role.enum';
import { GreenhouseMembershipEntity } from '../db/entities/greenhouse-membership.entity';
import { UserEntity } from '../users/entities/user.entity';

/** Comprueba la pertenencia persistente; nunca acepta un rol indicado por el cliente o el JWT. */
@Injectable()
export class GreenhouseAccessService {
  constructor(private readonly source: DataSource) {}

  /** Escapa el esquema configurado tanto en producción como en pruebas aisladas. */
  schema(): string {
    if (this.source.options.type !== 'postgres')
      throw new Error('Se requiere PostgreSQL.');
    return this.source.driver.escape(this.source.options.schema ?? 'public');
  }

  /**
   * Exige un rol en el invernadero solicitado, sin privilegios globales.
   * @param userId UUID de la cuenta autenticada.
   * @param greenhouseId Identificador bigint del invernadero, como cadena.
   * @param roles Roles permitidos para la operación.
   * @param manager Transacción opcional; bloquea la pertenencia mientras se realiza la escritura autorizada.
   * @returns Rol persistido y verificado.
   * @throws ForbiddenException si no hay pertenencia o el rol no autoriza la operación.
   */
  async require(
    userId: string,
    greenhouseId: string,
    roles: Role[] = [Role.ADMIN, Role.OPERATOR],
    manager?: EntityManager,
  ): Promise<Role> {
    const query = (manager ?? this.source)
      .getRepository(GreenhouseMembershipEntity)
      .createQueryBuilder('m')
      .innerJoin(UserEntity, 'u', 'u.databaseId = m.userId')
      .select('m.role', 'role')
      .where('u.id = :userId AND m.greenhouseId = :greenhouseId', {
        userId,
        greenhouseId,
      });
    if (manager) query.setLock('pessimistic_read', undefined, ['m']);
    const row = await query.getRawOne<{ role: Role }>();
    if (!row || !roles.includes(row.role))
      throw new ForbiddenException('No tienes permisos en este invernadero.');
    return row.role;
  }
}
