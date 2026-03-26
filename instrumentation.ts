export async function register() {
  if (
    process.env.NEXT_RUNTIME !== "nodejs" ||
    process.env.NODE_ENV === "production"
  ) {
    return;
  }

  const { ensureDemoLogWriterStarted } = await import("./scripts/demo-log-writer");
  ensureDemoLogWriterStarted();
}
