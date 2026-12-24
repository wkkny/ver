import { readdir, readFile } from "node:fs/promises";
import pg from "pg";

export type Query = (sql: string, params?: unknown[]) => Promise<any[]>;
export type Transaction = <T>(run: (query: Query) => Promise<T>) => Promise<T>;
export type AsUser = <T>(userId: string, run: (query: Query) => Promise<T>) => Promise<T>;

export function connect(url: string, onError: (error: unknown) => void) {
  const pool = new pg.Pool({ connectionString: url, max: 5, connectionTimeoutMillis: 10_000, query_timeout: 15_000 });
  pool.on("error", onError); // Without this, a dropped idle connection would crash Ver.
  const transaction: Transaction = async (run) => {
    const client = await pool.connect();
    let broken = false;
    try {
      await client.query("begin");
      const result = await run(async (sql, params) => (await client.query(sql, params)).rows);
      await client.query("commit");
      return result;
    } catch (error) {
      await client.query("rollback").catch(() => (broken = true));
      throw error;
    } finally {
      client.release(broken);
    }
  };
  return { transaction, close: () => pool.end() };
}

/** Runs queries that can only read and change one user's rows. The database enforces this, not only our code. */
export function createAsUser(transaction: Transaction): AsUser {
  return (userId, run) =>
    transaction(async (query) => {
      await query("select set_config('ver.user_id', $1, true)", [userId]);
      await query("set local role ver_app");
      return run(query);
    });
}

const MIGRATIONS = new URL("../migrations/", import.meta.url);

/** Applies new files from migrations/, in name order. Either all of them apply or none do. */
export async function migrate(transaction: Transaction) {
  const files = (await readdir(MIGRATIONS)).filter((name) => name.endsWith(".sql")).sort();
  await transaction(async (query) => {
    await query("select pg_advisory_xact_lock($1)", [8_370_001]);
    await query("create table if not exists migrations (name text primary key, applied_at timestamptz not null default now())");
    const applied = new Set((await query("select name from migrations")).map((row) => row.name));
    for (const name of files.filter((file) => !applied.has(file))) {
      await query(await readFile(new URL(name, MIGRATIONS), "utf8"));
      await query("insert into migrations (name) values ($1)", [name]);
    }
  });
}
