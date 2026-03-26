CREATE TABLE IF NOT EXISTS "AppConfig" (
  "id" INTEGER NOT NULL PRIMARY KEY,
  "sourceType" TEXT NOT NULL DEFAULT 'DIRECTORY',
  "sourcePath" TEXT,
  "lastScanAt" DATETIME,
  "lastScanMessage" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS "LogFileCheckpoint" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "filePath" TEXT NOT NULL,
  "generation" INTEGER NOT NULL DEFAULT 0,
  "byteOffset" BIGINT NOT NULL DEFAULT 0,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS "LogEntry" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "filePath" TEXT NOT NULL,
  "generation" INTEGER NOT NULL,
  "lineStart" BIGINT NOT NULL,
  "requestPath" TEXT NOT NULL,
  "normalizedPath" TEXT NOT NULL,
  "statusCode" INTEGER NOT NULL,
  "occurredAt" DATETIME NOT NULL,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS "LogFileCheckpoint_filePath_key"
  ON "LogFileCheckpoint"("filePath");

CREATE UNIQUE INDEX IF NOT EXISTS "LogEntry_filePath_generation_lineStart_key"
  ON "LogEntry"("filePath", "generation", "lineStart");

CREATE INDEX IF NOT EXISTS "LogEntry_occurredAt_idx"
  ON "LogEntry"("occurredAt");

CREATE INDEX IF NOT EXISTS "LogEntry_normalizedPath_idx"
  ON "LogEntry"("normalizedPath");

CREATE INDEX IF NOT EXISTS "LogEntry_normalizedPath_occurredAt_idx"
  ON "LogEntry"("normalizedPath", "occurredAt");
