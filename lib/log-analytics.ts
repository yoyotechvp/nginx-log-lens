import { promises as fs } from "fs";
import path from "path";

import { LogSourceType, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

declare global {
  var __nginxLogLensDirectorySnapshotCache: Map<string, string> | undefined;
}

const APP_CONFIG_ID = 1;
const CHUNK_SIZE = 64 * 1024;
const LOG_PROBE_SIZE = 8 * 1024;
const PAGE_SIZE = 20;

const MONTH_INDEX: Record<string, number> = {
  Jan: 0,
  Feb: 1,
  Mar: 2,
  Apr: 3,
  May: 4,
  Jun: 5,
  Jul: 6,
  Aug: 7,
  Sep: 8,
  Oct: 9,
  Nov: 10,
  Dec: 11,
};

const IGNORED_EXTENSIONS = new Set([".gz", ".zip", ".bz2", ".xz"]);

type SearchParamValue = string | string[] | undefined;

export type DashboardFilters = {
  filePath: string;
  from: string;
  to: string;
  pathFilter: string;
  page: number;
  fromDate?: Date;
  toDate?: Date;
};

export type DashboardRow = {
  path: string;
  count: number;
  statuses: Array<{
    statusCode: number;
    count: number;
  }>;
};

export type DashboardTrackedFile = {
  filePath: string;
  fileName: string;
  relativePath: string;
  isTracked: boolean;
  generation: number | null;
  byteOffset: bigint;
  updatedAt: Date | null;
  entryCount: number;
  lastLogAt: Date | null;
};

export type DashboardData = {
  config: Awaited<ReturnType<typeof getAppConfig>>;
  filters: DashboardFilters;
  totalStored: number;
  trackedFiles: number;
  trackedFileRows: DashboardTrackedFile[];
  trackedFilesMessage: string | null;
  selectedFilePath: string | null;
  selectedFile: DashboardTrackedFile | null;
  selectedFileTotalEntries: number;
  stats: {
    totalHits: number;
    uniqueApiCount: number;
    page: number;
    pageSize: number;
    totalPages: number;
    statusSummary: Array<{
      statusCode: number;
      count: number;
    }>;
    rows: DashboardRow[];
  };
};

export type ScanSummary = {
  scannedFiles: number;
  parsedLines: number;
  insertedEntries: number;
  skippedLines: number;
  message: string;
};

type SaveConfigInput = {
  sourcePath: string;
};

type ParsedLogEntry = {
  occurredAt: Date;
  requestPath: string;
  normalizedPath: string;
  statusCode: number;
};

export async function getAppConfig() {
  const config = await prisma.appConfig.upsert({
    where: { id: APP_CONFIG_ID },
    update: {},
    create: {
      id: APP_CONFIG_ID,
      sourceType: LogSourceType.DIRECTORY,
      sourcePath: null,
      lastScanMessage: "尚未执行扫描。",
    },
  });

  if (config.sourceType === LogSourceType.FILE) {
    return prisma.appConfig.update({
      where: { id: APP_CONFIG_ID },
      data: {
        sourceType: LogSourceType.DIRECTORY,
        sourcePath: config.sourcePath ? path.dirname(config.sourcePath) : null,
        lastScanAt: null,
        lastScanMessage: config.sourcePath
          ? "日志源已升级为目录模式，请确认目录路径后重新扫描。"
          : "请配置日志目录后再执行扫描。",
      },
    });
  }

  if (config.sourcePath) {
    try {
      const stats = await fs.stat(config.sourcePath);
      if (!stats.isDirectory()) {
        throw new Error("不是目录");
      }
    } catch {
      return prisma.appConfig.update({
        where: { id: APP_CONFIG_ID },
        data: {
          sourcePath: null,
          lastScanAt: null,
          lastScanMessage: "日志目录不存在或已被删除，请重新配置。",
        },
      });
    }
  }

  return config;
}

export async function saveAppConfig(input: SaveConfigInput) {
  const currentConfig = await getAppConfig();
  const normalizedPath = normalizeSourcePath(input.sourcePath);
  const sourceChanged =
    currentConfig.sourceType !== LogSourceType.DIRECTORY ||
    currentConfig.sourcePath !== normalizedPath;

  if (sourceChanged) {
    await prisma.$transaction([
      prisma.logEntry.deleteMany(),
      prisma.logFileCheckpoint.deleteMany(),
      prisma.appConfig.update({
        where: { id: APP_CONFIG_ID },
        data: {
          sourceType: LogSourceType.DIRECTORY,
          sourcePath: normalizedPath,
          lastScanAt: null,
          lastScanMessage: normalizedPath
            ? "日志源已更新，历史统计已清空，请手动重新扫描。"
            : "配置已保存，请填写服务端本机日志目录后再扫描。",
        },
      }),
    ]);
  } else {
    await prisma.appConfig.update({
      where: { id: APP_CONFIG_ID },
      data: {
        sourceType: LogSourceType.DIRECTORY,
        sourcePath: normalizedPath,
        lastScanMessage: normalizedPath
          ? currentConfig.lastScanMessage ?? "配置已保存。"
          : "配置已保存，请填写服务端本机日志目录后再扫描。",
      },
    });
  }

  return getAppConfig();
}

export async function scanConfiguredLogs(): Promise<ScanSummary> {
  await ensureDemoLogWriterStartedForDev();

  const config = await getAppConfig();

  if (!config.sourcePath) {
    return updateLastScan({
      scannedFiles: 0,
      parsedLines: 0,
      insertedEntries: 0,
      skippedLines: 0,
      message: "未配置日志目录，请先保存服务端本机日志目录。",
    });
  }

  if (!(await shouldScanDirectory(config.sourcePath))) {
    return updateLastScan({
      scannedFiles: 0,
      parsedLines: 0,
      insertedEntries: 0,
      skippedLines: 0,
      message: "日志目录未变化，已跳过本次扫描。",
    });
  }

  let filePaths: string[];

  try {
    filePaths = await resolveLogFiles(config.sourcePath);
  } catch (error) {
    return updateLastScan({
      scannedFiles: 0,
      parsedLines: 0,
      insertedEntries: 0,
      skippedLines: 0,
      message: getErrorMessage(error),
    });
  }

  if (filePaths.length === 0) {
    return updateLastScan({
      scannedFiles: 0,
      parsedLines: 0,
      insertedEntries: 0,
      skippedLines: 0,
      message: "未找到可扫描的日志文件。",
    });
  }

  const totals: ScanSummary = {
    scannedFiles: 0,
    parsedLines: 0,
    insertedEntries: 0,
    skippedLines: 0,
    message: "",
  };
  const errors: string[] = [];

  for (const filePath of filePaths) {
    try {
      const result = await scanSingleFile(filePath);
      totals.scannedFiles += result.scannedFiles;
      totals.parsedLines += result.parsedLines;
      totals.insertedEntries += result.insertedEntries;
      totals.skippedLines += result.skippedLines;
    } catch (error) {
      errors.push(`${filePath}: ${getErrorMessage(error)}`);
    }
  }

  const baseMessage = `扫描完成：${totals.scannedFiles} 个文件，新增 ${totals.insertedEntries} 条记录，解析 ${totals.parsedLines} 条有效日志，跳过 ${totals.skippedLines} 条。`;
  totals.message =
    errors.length > 0
      ? `${baseMessage} 另有 ${errors.length} 个错误。${errors.join(" | ")}`
      : baseMessage;

  return updateLastScan(totals);
}

async function shouldScanDirectory(sourcePath: string) {
  try {
    const currentSnapshot = await buildDirectorySnapshot(sourcePath);
    const cache = getDirectorySnapshotCache();
    const previousSnapshot = cache.get(sourcePath) ?? null;

    cache.set(sourcePath, currentSnapshot);
    return previousSnapshot === null || previousSnapshot !== currentSnapshot;
  } catch {
    const cache = getDirectorySnapshotCache();
    cache.delete(sourcePath);
    return true;
  }
}

async function buildDirectorySnapshot(sourcePath: string) {
  const entries = await fs.readdir(sourcePath, {
    withFileTypes: true,
  });

  const fileSignatures = await Promise.all(
    entries
      .filter((entry) => entry.isFile())
      .map(async (entry) => {
        const stats = await fs.stat(path.join(sourcePath, entry.name));
        return `${entry.name}:${stats.size}:${stats.mtimeMs}`;
      }),
  );

  return fileSignatures
    .sort((left, right) => left.localeCompare(right, "en"))
    .join("|");
}

function getDirectorySnapshotCache() {
  if (!globalThis.__nginxLogLensDirectorySnapshotCache) {
    globalThis.__nginxLogLensDirectorySnapshotCache = new Map<
      string,
      string
    >();
  }

  return globalThis.__nginxLogLensDirectorySnapshotCache;
}

async function ensureDemoLogWriterStartedForDev() {
  if (process.env.NODE_ENV !== "development") {
    return;
  }

  const { ensureDemoLogWriterStarted } = await import("@/scripts/demo-log-writer");
  ensureDemoLogWriterStarted();
}

export async function getDashboardData(
  filters: DashboardFilters,
): Promise<DashboardData> {
  await ensureDemoLogWriterStartedForDev();

  const config = await getAppConfig();
  const resolvedFilesResult = await inspectResolvedFiles(config);
  const [totalStored, checkpoints, groupedEntries] = await Promise.all([
    prisma.logEntry.count(),
    prisma.logFileCheckpoint.findMany({
      orderBy: [{ updatedAt: "desc" }, { filePath: "asc" }],
    }),
    prisma.logEntry.groupBy({
      by: ["filePath"],
      _count: {
        _all: true,
      },
      _max: {
        occurredAt: true,
      },
    }),
  ]);
  const groupedEntryMap = new Map(
    groupedEntries.map((item) => [
      item.filePath,
      {
        entryCount: item._count._all,
        lastLogAt: item._max.occurredAt ?? null,
      },
    ]),
  );
  const checkpointMap = new Map(
    checkpoints.map((checkpoint) => [checkpoint.filePath, checkpoint]),
  );
  const trackedFileRows = resolvedFilesResult.filePaths.map((filePath) => {
    const checkpoint = checkpointMap.get(filePath) ?? null;
    const group = groupedEntryMap.get(filePath) ?? null;

    return {
      filePath,
      fileName: path.basename(filePath),
      relativePath: getRelativeFilePath(config, filePath),
      isTracked: checkpoint !== null,
      generation: checkpoint?.generation ?? null,
      byteOffset: checkpoint?.byteOffset ?? BigInt(0),
      updatedAt: checkpoint?.updatedAt ?? null,
      entryCount: group?.entryCount ?? 0,
      lastLogAt: group?.lastLogAt ?? null,
    };
  });

  const trackedFiles = trackedFileRows.length;
  const selectedFilePath = resolveSelectedFilePath(
    filters.filePath,
    trackedFileRows,
  );
  const selectedFile =
    trackedFileRows.find((file) => file.filePath === selectedFilePath) ?? null;
  const displayedTrackedFileRows = [...trackedFileRows].sort(
    compareTrackedFilesForDisplay,
  );
  const where = buildLogEntryWhere(filters, selectedFilePath);
  const entries = await prisma.logEntry.findMany({
    where,
    select: {
      normalizedPath: true,
      statusCode: true,
    },
    orderBy: {
      occurredAt: "desc",
    },
  });

  const perPath = new Map<
    string,
    {
      path: string;
      count: number;
      statuses: Map<number, number>;
    }
  >();
  const statusSummary = new Map<number, number>();

  for (const entry of entries) {
    const row =
      perPath.get(entry.normalizedPath) ??
      {
        path: entry.normalizedPath,
        count: 0,
        statuses: new Map<number, number>(),
      };

    row.count += 1;
    row.statuses.set(
      entry.statusCode,
      (row.statuses.get(entry.statusCode) ?? 0) + 1,
    );
    perPath.set(entry.normalizedPath, row);

    statusSummary.set(
      entry.statusCode,
      (statusSummary.get(entry.statusCode) ?? 0) + 1,
    );
  }

  const rows = Array.from(perPath.values())
    .sort((left, right) => {
      if (right.count !== left.count) {
        return right.count - left.count;
      }

      return left.path.localeCompare(right.path, "zh-CN");
    })
    .map<DashboardRow>((row) => ({
      path: row.path,
      count: row.count,
      statuses: Array.from(row.statuses.entries())
        .sort((left, right) => left[0] - right[0])
        .map(([statusCode, count]) => ({
          statusCode,
          count,
        })),
    }));
  const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const currentPage = Math.min(filters.page, totalPages);
  const pagedRows = rows.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  );

  return {
    config,
    filters: {
      ...filters,
      filePath: selectedFilePath ?? "",
      page: currentPage,
    },
    totalStored,
    trackedFiles,
    trackedFileRows: displayedTrackedFileRows,
    trackedFilesMessage: resolvedFilesResult.message,
    selectedFilePath,
    selectedFile,
    selectedFileTotalEntries: selectedFile?.entryCount ?? 0,
    stats: {
      totalHits: entries.length,
      uniqueApiCount: perPath.size,
      page: currentPage,
      pageSize: PAGE_SIZE,
      totalPages,
      statusSummary: Array.from(statusSummary.entries())
        .sort((left, right) => left[0] - right[0])
        .map(([statusCode, count]) => ({
          statusCode,
          count,
        })),
      rows: pagedRows,
    },
  };
}

export function parseDashboardFilters(
  rawSearchParams: Record<string, SearchParamValue>,
): DashboardFilters {
  const filePath = getSingleValue(rawSearchParams.file)?.trim() ?? "";
  const from = getSingleValue(rawSearchParams.from)?.trim() ?? "";
  const to = getSingleValue(rawSearchParams.to)?.trim() ?? "";
  const pathFilter = getSingleValue(rawSearchParams.path)?.trim() ?? "";
  const page = clampInteger(getSingleValue(rawSearchParams.page), 1, 1, 100000);

  let fromDate = parseDateTimeInput(from);
  let toDate = parseDateTimeInput(to);

  if (fromDate && toDate && fromDate > toDate) {
    const swappedFrom = toDate;
    const swappedTo = fromDate;
    fromDate = swappedFrom;
    toDate = swappedTo;
  }

  return {
    filePath,
    from,
    to,
    pathFilter,
    page,
    fromDate,
    toDate,
  };
}

export function formatDateTime(date: Date | null | undefined) {
  if (!date) {
    return "未执行";
  }

  return new Intl.DateTimeFormat("zh-CN", {
    dateStyle: "medium",
    timeStyle: "medium",
  }).format(date);
}

export function formatNumber(value: number) {
  return new Intl.NumberFormat("zh-CN").format(value);
}

export function formatBytes(value: bigint | number) {
  const size = typeof value === "bigint" ? Number(value) : value;

  if (!Number.isFinite(size) || size <= 0) {
    return "0 B";
  }

  const units = ["B", "KB", "MB", "GB", "TB"];
  let current = size;
  let unitIndex = 0;

  while (current >= 1024 && unitIndex < units.length - 1) {
    current /= 1024;
    unitIndex += 1;
  }

  const digits = current >= 10 || unitIndex === 0 ? 0 : 1;
  return `${current.toFixed(digits)} ${units[unitIndex]}`;
}

export function getSourceTypeLabel() {
  return "目录扫描";
}

async function inspectResolvedFiles(
  config: Awaited<ReturnType<typeof getAppConfig>>,
) {
  if (!config.sourcePath) {
    return {
      filePaths: [],
      message: "未配置日志路径。",
    };
  }

  try {
    const filePaths = await resolveLogFiles(config.sourcePath);

    return {
      filePaths,
      message:
        filePaths.length === 0
          ? "当前路径下没有匹配到可解析的 Nginx access 日志文件。"
          : null,
    };
  } catch (error) {
    return {
      filePaths: [],
      message: getErrorMessage(error),
    };
  }
}

function buildLogEntryWhere(
  filters: DashboardFilters,
  selectedFilePath: string | null,
): Prisma.LogEntryWhereInput {
  const where: Prisma.LogEntryWhereInput = {};

  if (!selectedFilePath) {
    where.filePath = "__NO_MATCHED_FILE__";
  } else {
    where.filePath = selectedFilePath;
  }

  if (filters.fromDate || filters.toDate) {
    where.occurredAt = {};

    if (filters.fromDate) {
      where.occurredAt.gte = filters.fromDate;
    }

    if (filters.toDate) {
      where.occurredAt.lte = filters.toDate;
    }
  }

  if (filters.pathFilter) {
    where.normalizedPath = {
      contains: filters.pathFilter,
    };
  }

  return where;
}

function resolveSelectedFilePath(
  rawFilePath: string,
  availableFiles: DashboardTrackedFile[],
) {
  if (availableFiles.length === 0) {
    return null;
  }

  if (rawFilePath && availableFiles.some((file) => file.filePath === rawFilePath)) {
    return rawFilePath;
  }

  return [...availableFiles].sort(compareTrackedFilesForSelection)[0].filePath;
}

function compareTrackedFilesForSelection(
  left: DashboardTrackedFile,
  right: DashboardTrackedFile,
) {
  const rightLastLogAt = right.lastLogAt?.getTime() ?? 0;
  const leftLastLogAt = left.lastLogAt?.getTime() ?? 0;

  if (rightLastLogAt !== leftLastLogAt) {
    return rightLastLogAt - leftLastLogAt;
  }

  if (right.entryCount !== left.entryCount) {
    return right.entryCount - left.entryCount;
  }

  const rightUpdatedAt = right.updatedAt?.getTime() ?? 0;
  const leftUpdatedAt = left.updatedAt?.getTime() ?? 0;

  if (rightUpdatedAt !== leftUpdatedAt) {
    return rightUpdatedAt - leftUpdatedAt;
  }

  return left.filePath.localeCompare(right.filePath, "en");
}

function compareTrackedFilesForDisplay(
  left: DashboardTrackedFile,
  right: DashboardTrackedFile,
) {
  const byRelativePath = left.relativePath.localeCompare(
    right.relativePath,
    "zh-CN",
    {
      numeric: true,
      sensitivity: "base",
    },
  );

  if (byRelativePath !== 0) {
    return byRelativePath;
  }

  return left.filePath.localeCompare(right.filePath, "en");
}

function getRelativeFilePath(
  config: Awaited<ReturnType<typeof getAppConfig>>,
  filePath: string,
) {
  if (!config.sourcePath) {
    return path.basename(filePath);
  }

  const relativePath = path.relative(config.sourcePath, filePath);
  return relativePath || path.basename(filePath);
}

function normalizeSourcePath(rawPath: string) {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return null;
  }

  return path.resolve(trimmed);
}

async function resolveLogFiles(sourcePath: string) {
  const stats = await fs.stat(sourcePath);

  if (!stats.isDirectory()) {
    throw new Error("配置的日志路径不是目录，请改为填写目录路径。");
  }

  const entries = await fs.readdir(sourcePath, {
    withFileTypes: true,
  });

  const resolvedEntries = await Promise.all(
    entries.map(async (entry) => {
      if (!entry.isFile()) {
        return null;
      }

      const extension = path.extname(entry.name).toLowerCase();
      if (IGNORED_EXTENSIONS.has(extension)) {
        return null;
      }

      const filePath = path.join(sourcePath, entry.name);
      const shouldInclude = await isLikelyNginxAccessLog(filePath, entry.name);
      return shouldInclude ? filePath : null;
    }),
  );

  return resolvedEntries
    .filter((filePath): filePath is string => filePath !== null)
    .sort((left, right) => left.localeCompare(right, "en"));
}

async function scanSingleFile(filePath: string) {
  const stats = await fs.stat(filePath);

  if (!stats.isFile()) {
    throw new Error("目标不是普通文件。");
  }

  const checkpoint = await prisma.logFileCheckpoint.findUnique({
    where: { filePath },
  });

  let generation = checkpoint?.generation ?? 0;
  let startOffset = checkpoint ? Number(checkpoint.byteOffset) : 0;

  if (stats.size < startOffset) {
    generation += 1;
    startOffset = 0;
  }

  const parsed = await readAndParseFileTail(
    filePath,
    startOffset,
    stats.size,
    generation,
  );

  await prisma.$transaction(async (tx) => {
    if (parsed.entries.length > 0) {
      await tx.logEntry.createMany({
        data: parsed.entries,
      });
    }

    await tx.logFileCheckpoint.upsert({
      where: { filePath },
      update: {
        generation,
        byteOffset: parsed.finalOffset,
      },
      create: {
        filePath,
        generation,
        byteOffset: parsed.finalOffset,
      },
    });
  });

  return {
    scannedFiles: 1,
    parsedLines: parsed.parsedLines,
    insertedEntries: parsed.entries.length,
    skippedLines: parsed.skippedLines,
  };
}

async function readAndParseFileTail(
  filePath: string,
  startOffset: number,
  maxOffset: number,
  generation: number,
) {
  const fileHandle = await fs.open(filePath, "r");
  const entries: Prisma.LogEntryCreateManyInput[] = [];
  let parsedLines = 0;
  let skippedLines = 0;
  let position = startOffset;
  let remainder = Buffer.alloc(0);

  try {
    while (position < maxOffset) {
      const bytesToRead = Math.min(CHUNK_SIZE, maxOffset - position);
      const buffer = Buffer.allocUnsafe(bytesToRead);
      const { bytesRead } = await fileHandle.read(buffer, 0, bytesToRead, position);

      if (bytesRead === 0) {
        break;
      }

      position += bytesRead;
      const chunk =
        remainder.length === 0
          ? buffer.subarray(0, bytesRead)
          : Buffer.concat([remainder, buffer.subarray(0, bytesRead)]);
      const chunkStart = position - chunk.length;
      let lineStart = 0;

      for (let index = 0; index < chunk.length; index += 1) {
        if (chunk[index] !== 10) {
          continue;
        }

        let lineEnd = index;
        if (lineEnd > lineStart && chunk[lineEnd - 1] === 13) {
          lineEnd -= 1;
        }

        const line = chunk.subarray(lineStart, lineEnd).toString("utf8").trim();
        const absoluteLineStart = chunkStart + lineStart;

        if (line.length > 0) {
          const parsedEntry = parseNginxLine(line);

          if (parsedEntry) {
            parsedLines += 1;
            entries.push({
              filePath,
              generation,
              lineStart: BigInt(absoluteLineStart),
              requestPath: parsedEntry.requestPath,
              normalizedPath: parsedEntry.normalizedPath,
              statusCode: parsedEntry.statusCode,
              occurredAt: parsedEntry.occurredAt,
            });
          } else {
            skippedLines += 1;
          }
        }

        lineStart = index + 1;
      }

      remainder = chunk.subarray(lineStart);
    }
  } finally {
    await fileHandle.close();
  }

  return {
    entries,
    parsedLines,
    skippedLines,
    finalOffset: BigInt(position - remainder.length),
  };
}

function parseNginxLine(line: string): ParsedLogEntry | null {
  const match = line.match(/^\S+ \S+ \S+ \[([^\]]+)\] "([^"]*)" (\d{3}) /);

  if (!match) {
    return null;
  }

  const occurredAt = parseNginxTime(match[1]);
  if (!occurredAt) {
    return null;
  }

  const requestPath = extractRequestPath(match[2]);
  if (!requestPath) {
    return null;
  }

  return {
    occurredAt,
    requestPath,
    normalizedPath: normalizeRequestPath(requestPath),
    statusCode: Number.parseInt(match[3], 10),
  };
}

async function isLikelyNginxAccessLog(filePath: string, fileName: string) {
  const fileHandle = await fs.open(filePath, "r");

  try {
    const stats = await fileHandle.stat();
    if (stats.size === 0) {
      return looksLikeAccessLogName(fileName);
    }

    const bytesToRead = Math.min(LOG_PROBE_SIZE, stats.size);
    const buffer = Buffer.allocUnsafe(bytesToRead);
    const { bytesRead } = await fileHandle.read(buffer, 0, bytesToRead, 0);
    const sample = buffer.subarray(0, bytesRead).toString("utf8");
    const lines = sample.split(/\r?\n/);

    return (
      lines.some((line) => parseNginxLine(line.trim()) !== null) ||
      looksLikeAccessLogName(fileName)
    );
  } finally {
    await fileHandle.close();
  }
}

function looksLikeAccessLogName(fileName: string) {
  return /access/i.test(fileName);
}

function extractRequestPath(request: string) {
  const parts = request.trim().split(/\s+/);
  if (parts.length < 2) {
    return null;
  }

  return parts[1];
}

function normalizeRequestPath(requestPath: string) {
  if (requestPath.startsWith("http://") || requestPath.startsWith("https://")) {
    try {
      const absoluteUrl = new URL(requestPath);
      return absoluteUrl.pathname || "/";
    } catch {
      return requestPath.split("?")[0] || requestPath;
    }
  }

  const withoutFragment = requestPath.split("#")[0] ?? requestPath;
  const withoutQuery = withoutFragment.split("?")[0] ?? withoutFragment;

  if (!withoutQuery) {
    return "/";
  }

  return withoutQuery.startsWith("/") ? withoutQuery : `/${withoutQuery}`;
}

function parseNginxTime(rawValue: string) {
  const match = rawValue.match(
    /^(\d{2})\/([A-Za-z]{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2}) ([+-]\d{4})$/,
  );

  if (!match) {
    return null;
  }

  const month = MONTH_INDEX[match[2]];
  if (month === undefined) {
    return null;
  }

  const year = Number.parseInt(match[3], 10);
  const day = Number.parseInt(match[1], 10);
  const hour = Number.parseInt(match[4], 10);
  const minute = Number.parseInt(match[5], 10);
  const second = Number.parseInt(match[6], 10);
  const offset = match[7];
  const sign = offset.startsWith("-") ? -1 : 1;
  const offsetHours = Number.parseInt(offset.slice(1, 3), 10);
  const offsetMinutes = Number.parseInt(offset.slice(3, 5), 10);
  const totalOffsetMinutes = sign * (offsetHours * 60 + offsetMinutes);

  const utcTimestamp =
    Date.UTC(year, month, day, hour, minute, second) -
    totalOffsetMinutes * 60 * 1000;

  return new Date(utcTimestamp);
}

function parseDateTimeInput(rawValue: string) {
  if (!rawValue) {
    return undefined;
  }

  const parsed = new Date(rawValue);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

function clampInteger(
  rawValue: string | undefined,
  fallback: number,
  min: number,
  max: number,
) {
  const parsed = rawValue ? Number.parseInt(rawValue, 10) : Number.NaN;

  if (Number.isNaN(parsed)) {
    return fallback;
  }

  return Math.min(Math.max(parsed, min), max);
}

function getSingleValue(value: SearchParamValue) {
  if (Array.isArray(value)) {
    return value[0];
  }

  return value;
}

async function updateLastScan(summary: ScanSummary) {
  await prisma.appConfig.update({
    where: { id: APP_CONFIG_ID },
    data: {
      lastScanAt: new Date(),
      lastScanMessage: summary.message,
    },
  });

  return summary;
}

function getErrorMessage(error: unknown) {
  if (error instanceof Error) {
    return error.message;
  }

  return "发生未知错误。";
}
