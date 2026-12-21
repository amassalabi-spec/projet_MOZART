import { Entity, PrimaryGeneratedColumn, Column } from "typeorm";

@Entity()
export class User {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column({ unique: true, length: 255 })
  email!: string;

  @Column({ length: 255 })
  password!: string;

  @Column({ nullable: true, length: 100 })
  name!: string | null;

  @Column({ default: false })
  isActive!: boolean;

  @Column({ type: "timestamp", default: "CURRENT_TIMESTAMP" })
  createdAt!: Date;
}
