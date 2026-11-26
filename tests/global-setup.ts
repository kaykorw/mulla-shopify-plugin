import { execSync } from "node:child_process";
import { rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Builds a fresh SQLite test database by applying the real migrations (which also checks that
 * they match the schema). The file is the test run's own scratch database: prisma/test.sqlite.
 */
export default function setup(): void {
  const file = fileURLToPath(new URL("../prisma/test.sqlite", import.meta.url));
  for (const suffix of ["", "-journal"]) rmSync(file + suffix, { force: true });

  execSync("npx prisma migrate deploy", {
    stdio: "pipe",
    env: { ...process.env, DATABASE_URL: "file:./test.sqlite", PRISMA_HIDE_UPDATE_MESSAGE: "1" },
  });
}
