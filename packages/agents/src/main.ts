// Standalone daemon entry point.
//   CALIXTO_DB=<path> node src/main.ts
// Optional: CALIXTO_BACKUP_DIR (default <db dir>/backups), CALIXTO_BACKUP_INTERVAL_MS (default 1 hour),
//           CALIXTO_BACKUP_KEEP (default 24).
// The session token is read from the first line of STDIN so it never appears in the command line or the
// environment, where other local processes could read it.
// On start it prints ONE JSON line to STDOUT:
//   {"pipe":"<name>","quarantined":null|{"path","reason"},"suggestedBackup":null|"<path>"}
// If the database was damaged it was moved to <db dir>/quarantine (never deleted), a fresh one was created, and
// the newest valid backup is only *suggested*: restoring is the user's decision.
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { createContext, openDatabaseSafe, startBackupSchedule } from "@calixto/core";
import { AgentsDaemon } from "./server.ts";

const dbPath = process.env["CALIXTO_DB"];
if (!dbPath) {
  process.stderr.write("CALIXTO_DB is required\n");
  process.exit(2);
}

const lines = createInterface({ input: process.stdin });
const token = await new Promise<string>((resolve) => lines.once("line", resolve));

const dataDir = dirname(dbPath);
const backupDir = process.env["CALIXTO_BACKUP_DIR"] ?? join(dataDir, "backups");
const opened = openDatabaseSafe(dbPath, { quarantineDir: join(dataDir, "quarantine"), backupDir });
const { db } = opened;
if (opened.quarantined) process.stderr.write(`[agents] database was damaged and moved to quarantine: ${opened.quarantined.reason}\n`);

const stopBackups = startBackupSchedule({
  db,
  dir: backupDir,
  intervalMs: Number(process.env["CALIXTO_BACKUP_INTERVAL_MS"] ?? 60 * 60 * 1000),
  keep: Number(process.env["CALIXTO_BACKUP_KEEP"] ?? 24),
  onError: (error) => process.stderr.write(`[agents] backup failed: ${error instanceof Error ? error.message : "unknown error"}\n`),
});

const daemon = new AgentsDaemon({ ctx: createContext(db), token, log: (m) => process.stderr.write(`[agents] ${m}\n`) });
const pipe = await daemon.listen();
process.stdout.write(
  `${JSON.stringify({ pipe, quarantined: opened.quarantined, suggestedBackup: opened.suggestedBackup?.path ?? null })}\n`,
);

const shutdown = async () => {
  stopBackups();
  await daemon.close();
  db.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
// Closing stdin (the parent died or released us) is the portable "please stop" signal on Windows.
process.stdin.on("end", shutdown);
