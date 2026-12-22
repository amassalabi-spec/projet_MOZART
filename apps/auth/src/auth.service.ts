import { ConflictException, Injectable, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import { argon2id, hash, verify } from "argon2";
import { randomBytes } from "node:crypto";
import { openDatabase } from "./migrate";
import { credentials } from "./auth.dto";

const fields = 'id, email, display_name AS "displayName"';
const options = { type: argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

@Injectable()
export class AuthService {
  private readonly db = openDatabase();
  private readonly dummy = hash(randomBytes(32), options);

  async onModuleInit() { await this.ready(); }
  async onModuleDestroy() { await this.db.end(); }

  async ready() {
    try { await this.db.query("SELECT id FROM accounts LIMIT 0"); }
    catch { throw new ServiceUnavailableException(); }
    return { status: "ok" };
  }

  async signup(body: unknown) {
    const { email, password, displayName } = credentials(body, true);
    const digest = await hash(password, options);
    const { rows } = await this.db.query(
      "INSERT INTO accounts(email, display_name, password_hash) VALUES ($1,$2,$3) " +
      "ON CONFLICT (email) DO NOTHING RETURNING " + fields, [email, displayName, digest]);
    if (!rows[0]) throw new ConflictException("Cette adresse est déjà utilisée");
    return rows[0];
  }

  async signin(body: unknown): Promise<string> {
    const { email, password } = credentials(body, false);
    const { rows } = await this.db.query("SELECT id, password_hash FROM accounts WHERE email=$1", [email]);
    const valid = await verify(rows[0]?.password_hash ?? await this.dummy, password);
    if (!valid || !rows[0]) throw new UnauthorizedException("Identifiants invalides");
    return rows[0].id;
  }

  async profile(id: string) {
    const { rows } = await this.db.query("SELECT " + fields + " FROM accounts WHERE id=$1", [id]);
    if (!rows[0]) throw new UnauthorizedException();
    return rows[0];
  }
}
