"use server";

import { refresh } from "next/cache";

import { saveAppConfig, scanConfiguredLogs } from "@/lib/log-analytics";

export async function saveLogSourceConfig(formData: FormData) {
  const sourcePathValue = formData.get("sourcePath");

  const config = await saveAppConfig({
    sourcePath: typeof sourcePathValue === "string" ? sourcePathValue : "",
  });

  if (config.sourcePath) {
    await scanConfiguredLogs();
  }

  refresh();
}

export async function scanLogsIncrementally() {
  return scanConfiguredLogs();
}
