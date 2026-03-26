import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";

import type { PrismaClient } from "@prisma/client";

let analytics: typeof import("@/lib/log-analytics");
let prisma: PrismaClient;
let databasePath = "";
const tempDirectories: string[] = [];

before(async () => {
  process.env.LOG_WRITER_ENABLED = "0";
  process.env.DATABASE_URL = `file:./test-log-analytics-${Date.now()}.db`;
  databasePath = path.resolve(
    process.cwd(),
    "prisma",
    process.env.DATABASE_URL.slice("file:".length).replace(/^\.\//, ""),
  );

  initializeTestDatabase(databasePath);
  analytics = await import("@/lib/log-analytics");
  ({ prisma } = await import("@/lib/prisma"));
});

beforeEach(async () => {
  globalThis.__nginxLogLensDirectorySnapshotCache = undefined;

  await prisma.logEntry.deleteMany();
  await prisma.logFileCheckpoint.deleteMany();
  await prisma.appConfig.deleteMany();
});

after(async () => {
  await prisma.$disconnect();
  removeDatabaseFiles(databasePath);

  for (const directory of tempDirectories) {
    await rm(directory, { recursive: true, force: true });
  }
});

describe("log analytics", () => {
  it("parses filters and swaps reversed time range", () => {
    const filters = analytics.parseDashboardFilters({
      from: "2026-03-26T12:00",
      to: "2026-03-26T10:00",
      page: "-3",
    });

    assert.equal(filters.page, 1);
    assert.equal(filters.fromDate?.getTime(), new Date("2026-03-26T10:00").getTime());
    assert.equal(filters.toDate?.getTime(), new Date("2026-03-26T12:00").getTime());
  });

  it("scans nginx access logs, normalizes URL, and supports filtering", async () => {
    const logDirectory = await createTempLogDirectory();
    const accessLogPath = path.join(logDirectory, "access.log");
    const errorLogPath = path.join(logDirectory, "error.log");

    await writeFile(
      accessLogPath,
      [
        buildAccessLogLine("25/Mar/2026:10:00:00 +0800", "GET", "/api/users?id=1", 200),
        buildAccessLogLine("25/Mar/2026:10:02:00 +0800", "GET", "/api/users?id=2", 500),
        buildAccessLogLine("25/Mar/2026:11:00:00 +0800", "POST", "/api/orders?source=web", 201),
      ].join(""),
      "utf8",
    );
    await writeFile(
      errorLogPath,
      '2026/03/25 10:00:00 [error] 1234#0: *1 upstream timed out while reading response header from upstream\n',
      "utf8",
    );

    await analytics.saveAppConfig({ sourcePath: logDirectory });
    const summary = await analytics.scanConfiguredLogs();

    assert.equal(summary.scannedFiles, 1);
    assert.equal(summary.insertedEntries, 3);

    const dashboard = await analytics.getDashboardData(
      analytics.parseDashboardFilters({ file: accessLogPath }),
    );

    assert.equal(dashboard.trackedFiles, 1);
    assert.equal(dashboard.selectedFileTotalEntries, 3);
    assert.deepEqual(
      dashboard.stats.rows.map((row) => ({ path: row.path, count: row.count })),
      [
        { path: "/api/users", count: 2 },
        { path: "/api/orders", count: 1 },
      ],
    );
    assert.deepEqual(dashboard.stats.statusSummary, [
      { statusCode: 200, count: 1 },
      { statusCode: 201, count: 1 },
      { statusCode: 500, count: 1 },
    ]);

    const filteredDashboard = await analytics.getDashboardData(
      analytics.parseDashboardFilters({
        file: accessLogPath,
        path: "/api/users",
        from: "2026-03-25T09:59",
        to: "2026-03-25T10:30",
      }),
    );

    assert.equal(filteredDashboard.stats.totalHits, 2);
    assert.equal(filteredDashboard.stats.uniqueApiCount, 1);
  });
});

function initializeTestDatabase(targetPath: string) {
  removeDatabaseFiles(targetPath);

  const sqlPath = path.resolve(process.cwd(), "prisma", "init.sql");
  const sql = readFileSync(sqlPath, "utf8");
  const database = new DatabaseSync(targetPath);

  try {
    database.exec("PRAGMA journal_mode = WAL;");
    database.exec(sql);
  } finally {
    database.close();
  }
}

function removeDatabaseFiles(targetPath: string) {
  for (const suffix of ["", "-shm", "-wal"]) {
    rmSync(`${targetPath}${suffix}`, { force: true });
  }
}

async function createTempLogDirectory() {
  const directory = await mkdtemp(path.join(os.tmpdir(), "nginx-log-lens-test-"));
  tempDirectories.push(directory);
  return directory;
}

function buildAccessLogLine(
  nginxTime: string,
  method: string,
  requestPath: string,
  statusCode: number,
) {
  return `10.10.10.10 - - [${nginxTime}] "${method} ${requestPath} HTTP/1.1" ${statusCode} 512 "-" "test-agent"\n`;
}
