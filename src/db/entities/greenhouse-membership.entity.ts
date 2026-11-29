import { Check, Column, Entity, PrimaryColumn } from 'typeorm';
import { Role } from '../../users/role.enum';

/** Pertenencia y rol persistidos de una cuenta en un invernadero. */
@Entity({ name: 'UsuarioInvernadero' })
@Check(
  'CK_UsuarioInvernadero_Rol',
  `"rol_UsuarioInvernadero" IN ('ADMIN', 'OPERATOR')`,
)
export class GreenhouseMembershipEntity {
  @PrimaryColumn({
    name: 'idUsuario_UsuarioInvernadero',
    type: 'bigint',
    primaryKeyConstraintName: 'PK_UsuarioInvernadero',
  })
  userId!: string;

  @PrimaryColumn({
    name: 'idInvernadero_UsuarioInvernadero',
    type: 'bigint',
    primaryKeyConstraintName: 'PK_UsuarioInvernadero',
  })
  greenhouseId!: string;

  @Column({
    name: 'fechaAsignacion',
    type: 'timestamp without time zone',
    default: () => 'CURRENT_TIMESTAMP',
  })
  assignedAt!: Date;

  @Column({
    name: 'rol_UsuarioInvernadero',
    type: 'varchar',
    length: 20,
    default: 'OPERATOR',
  })
  role!: Role;
}
