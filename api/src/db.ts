import { Injectable, OnModuleDestroy } from "@nestjs/common";
import { Pool, PoolClient, types } from "pg";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
types.setTypeParser(1700, Number);
types.setTypeParser(1082, (x: string) => x);
@Injectable()
export class Database implements OnModuleDestroy {
  pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 12,
    options: "-c timezone=UTC",
  });
  async init() {
    for (const file of readdirSync(resolve("sql"))
      .filter((f) => /^\d+.*\.sql$/.test(f))
      .sort())
      await this.pool.query(readFileSync(resolve("sql", file), "utf8"));
  }
  async query(sql: string, args: any[] = []) {
    return (await this.pool.query(sql, args)).rows;
  }
  async tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    try {
      await c.query("BEGIN");
      const v = await fn(c);
      await c.query("COMMIT");
      return v;
    } catch (e) {
      await c.query("ROLLBACK");
      throw e;
    } finally {
      c.release();
    }
  }
  async onModuleDestroy() {
    await this.pool.end();
  }
}
export type Conn = PoolClient;
export const rows = async (c: Conn, sql: string, args: any[] = []) =>
  (await c.query(sql, args)).rows;
export const one = async (c: Conn, sql: string, args: any[] = []) =>
  (await rows(c, sql, args))[0];
