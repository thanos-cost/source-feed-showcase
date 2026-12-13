// Backup and restore of the engine's data folder.
// A backup is a plain folder: a consistent copy of the database (made with
// VACUUM INTO, safe while the page server has the database open) plus every
// other file in the data folder (config.json, logs). Restore copies a backup
// into a new or empty folder and never overwrites existing data.
import { cpSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { openDb } from "./db.ts";

const DB_FILE = "source-feed.sqlite";

export function backup(dataDir: string, backupDir: string): void {
  if (existsSync(backupDir)) throw new Error(`Backup folder already exists: ${backupDir}`);
  mkdirSync(backupDir, { recursive: true });
  const db = openDb(dataDir);
  try {
    db.prepare("VACUUM INTO ?").run(join(resolve(backupDir), DB_FILE));
  } finally {
    db.close();
  }
  for (const name of readdirSync(dataDir)) {
    if (name.startsWith(DB_FILE)) continue; // the database and its -wal/-shm files
    cpSync(join(dataDir, name), join(backupDir, name), { recursive: true });
  }
}

export function restore(backupDir: string, dataDir: string): void {
  if (!existsSync(join(backupDir, DB_FILE))) throw new Error(`Not a Source Feed backup (no ${DB_FILE}): ${backupDir}`);
  if (existsSync(dataDir) && readdirSync(dataDir).length > 0) throw new Error(`Restore folder is not empty: ${dataDir}`);
  cpSync(backupDir, dataDir, { recursive: true });
}
