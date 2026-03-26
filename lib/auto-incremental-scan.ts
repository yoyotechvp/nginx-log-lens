export type IncrementalScanRefreshSnapshot = {
  scannedFiles: number;
  insertedEntries: number;
};

export function shouldRefreshAfterIncrementalScan(
  lastAppliedSnapshot: IncrementalScanRefreshSnapshot | null,
  summary: IncrementalScanRefreshSnapshot,
) {
  return summary.insertedEntries > 0;
}
