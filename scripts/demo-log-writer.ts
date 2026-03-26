import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";

type LogPattern = {
  method: string;
  path: string;
  queries: string[];
  statuses: number[];
};

type LogStream = {
  fileName: string;
  patterns: LogPattern[];
};

declare global {
  var __nginxLogLensWriterStarted: boolean | undefined;
  var __nginxLogLensWriterTimer: NodeJS.Timeout | undefined;
  var __nginxLogLensWriterCleanupRegistered: boolean | undefined;
}

const months = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const RUN_FLAG = "--run-demo-log-writer";
const intervalMs = clampNumber(
  process.env.LOG_WRITER_INTERVAL_MS,
  1500,
  250,
  30000,
);
const outputDirectory = path.resolve(
  process.env.LOG_WRITER_DIR ??
    path.join(/* turbopackIgnore: true */ process.cwd(), "logs"),
);

const streams: LogStream[] = [
  {
    fileName: "access.log",
    patterns: [
      {
        method: "GET",
        path: "/api/dashboard/summary",
        queries: ["tenant=main", "tenant=ops", "tenant=retail"],
        statuses: [200, 200, 200, 304, 500],
      },
      {
        method: "GET",
        path: "/api/orders",
        queries: ["status=open", "status=paid", "status=closed"],
        statuses: [200, 200, 404, 502],
      },
      {
        method: "POST",
        path: "/api/orders",
        queries: ["source=web", "source=admin"],
        statuses: [201, 201, 400, 409],
      },
    ],
  },
  {
    fileName: "access-auth.log",
    patterns: [
      {
        method: "POST",
        path: "/api/auth/login",
        queries: ["channel=web", "channel=app", "channel=wx"],
        statuses: [200, 200, 401, 429],
      },
      {
        method: "POST",
        path: "/api/auth/refresh",
        queries: ["token=demo", "token=staging"],
        statuses: [200, 401, 498],
      },
      {
        method: "GET",
        path: "/api/profile",
        queries: ["include=teams", "include=roles", "include=settings"],
        statuses: [200, 200, 403, 404],
      },
    ],
  },
  {
    fileName: "access-2026-03-24.log",
    patterns: [
      {
        method: "GET",
        path: "/api/metrics/traffic",
        queries: ["window=1h", "window=6h", "window=24h"],
        statuses: [200, 200, 200, 504],
      },
      {
        method: "GET",
        path: "/api/inventory",
        queries: ["warehouse=sh", "warehouse=bj", "warehouse=hz"],
        statuses: [200, 200, 206, 500],
      },
      {
        method: "PATCH",
        path: "/api/inventory/reconcile",
        queries: ["dryRun=1", "dryRun=0"],
        statuses: [200, 202, 409],
      },
    ],
  },
];

const referrers = [
  "-",
  "https://app.example.com/dashboard",
  "https://ops.example.com/overview",
  "https://m.example.com/home",
];
const userAgents = [
  "Nginx Log Lens Demo Writer",
  "Mozilla/5.0 Demo Browser",
  "curl/8.7.1",
  "PostmanRuntime/7.43.0",
];

export function ensureDemoLogWriterStarted() {
  if (!isWriterEnabled() || globalThis.__nginxLogLensWriterStarted) {
    return;
  }

  globalThis.__nginxLogLensWriterStarted = true;
  registerCleanupHandlers();
  void startWriterLoop();
}

async function startWriterLoop() {
  try {
    await mkdir(outputDirectory, { recursive: true });
    await writeRandomEntry();

    const timer = setInterval(() => {
      void writeRandomEntry();
    }, intervalMs);

    globalThis.__nginxLogLensWriterTimer = timer;
    console.log(
      `[nginx-log-lens] demo writer streaming logs into ${outputDirectory} every ${intervalMs}ms.`,
    );
  } catch (error) {
    globalThis.__nginxLogLensWriterStarted = false;
    console.error("[nginx-log-lens] demo writer failed to start.", error);
  }
}

async function writeRandomEntry() {
  const stream = pickRandom(streams);
  const pattern = pickRandom(stream.patterns);
  const line = buildLogLine(pattern);
  const filePath = path.join(outputDirectory, stream.fileName);

  await appendFile(filePath, line, "utf8");
}

function isWriterEnabled() {
  if (process.env.LOG_WRITER_ENABLED !== undefined) {
    return process.env.LOG_WRITER_ENABLED !== "0";
  }

  return process.env.NODE_ENV !== "production";
}

function registerCleanupHandlers() {
  if (globalThis.__nginxLogLensWriterCleanupRegistered) {
    return;
  }

  const cleanup = () => stopDemoLogWriter();

  process.once("exit", cleanup);
  process.once("SIGINT", cleanup);
  process.once("SIGTERM", cleanup);
  globalThis.__nginxLogLensWriterCleanupRegistered = true;
}

function stopDemoLogWriter() {
  const timer = globalThis.__nginxLogLensWriterTimer;
  if (timer) {
    clearInterval(timer);
  }

  globalThis.__nginxLogLensWriterTimer = undefined;
  globalThis.__nginxLogLensWriterStarted = false;
}

function buildLogLine(pattern: LogPattern) {
  const now = new Date(Date.now() + randomInteger(-800, 2200));
  const statusCode = pickRandom(pattern.statuses);
  const query = pickRandom(pattern.queries);
  const requestPath = query ? `${pattern.path}?${query}` : pattern.path;
  const bytes = randomInteger(320, 4096);
  const referrer = pickRandom(referrers);
  const userAgent = pickRandom(userAgents);
  const ip = `${randomInteger(10, 220)}.${randomInteger(1, 254)}.${randomInteger(1, 254)}.${randomInteger(10, 254)}`;

  return `${ip} - - [${formatNginxTime(now)}] "${pattern.method} ${requestPath} HTTP/1.1" ${statusCode} ${bytes} "${referrer}" "${userAgent}"\n`;
}

function formatNginxTime(date: Date) {
  const day = pad(date.getDate());
  const month = months[date.getMonth()];
  const year = date.getFullYear();
  const hour = pad(date.getHours());
  const minute = pad(date.getMinutes());
  const second = pad(date.getSeconds());
  const offsetMinutes = -date.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const absoluteOffset = Math.abs(offsetMinutes);
  const offsetHour = pad(Math.floor(absoluteOffset / 60));
  const offsetMinute = pad(absoluteOffset % 60);

  return `${day}/${month}/${year}:${hour}:${minute}:${second} ${sign}${offsetHour}${offsetMinute}`;
}

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function pickRandom<T>(values: T[]) {
  return values[randomInteger(0, values.length - 1)];
}

function randomInteger(min: number, max: number) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function parseNumber(value: string | undefined) {
  if (!value) {
    return null;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isNaN(parsed) ? null : parsed;
}

function clampNumber(
  rawValue: string | undefined,
  fallback: number,
  min: number,
  max: number,
) {
  const parsed = parseNumber(rawValue);
  if (parsed === null) {
    return fallback;
  }

  return Math.min(Math.max(parsed, min), max);
}

if (process.argv.includes(RUN_FLAG)) {
  ensureDemoLogWriterStarted();
}
