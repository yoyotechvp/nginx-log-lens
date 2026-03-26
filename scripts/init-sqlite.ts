import "dotenv/config";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const databaseUrl = process.env.DATABASE_URL || "file:./dev.db";

if (!databaseUrl?.startsWith("file:")) {
  throw new Error("DATABASE_URL 必须是 file: 开头的 SQLite 连接串。");
}

const rawPath = databaseUrl.slice("file:".length);
const databasePath = path.isAbsolute(rawPath)
  ? rawPath
  : path.resolve(process.cwd(), "prisma", rawPath.replace(/^\.\//, ""));
const databaseDir = path.dirname(databasePath);
const sqlPath = path.resolve(process.cwd(), "prisma", "init.sql");

mkdirSync(databaseDir, { recursive: true });

const sql = readFileSync(sqlPath, "utf8");
const database = new DatabaseSync(databasePath);

try {
  database.exec("PRAGMA journal_mode = WAL;");
  database.exec(sql);
  console.log(`SQLite schema initialized at ${databasePath}`);
} finally {
  database.close();
}
