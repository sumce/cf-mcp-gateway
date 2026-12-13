// The D1 migration is embedded by Vite at test startup. This avoids evaluating
// Node-only migration helpers inside the workerd test runner.
import migrationSql from "../../migrations/0001_init.sql?raw";

let applied = false;

export async function applyMigrations(db: D1Database): Promise<void> {
  if (applied) return;
  const statements = migrationSql
    .split(";")
    .map((statement) => statement.trim())
    .filter(Boolean);
  for (const statement of statements) await db.prepare(statement).run();
  applied = true;
}
