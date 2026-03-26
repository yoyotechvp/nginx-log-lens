export type IncrementalScanRefreshSnapshot = {
  scannedFiles: number;
  insertedEntries: number;
};

export function shouldRefreshAfterIncrementalScan(
  lastAppliedSnapshot: IncrementalScanRefreshSnapshot | null,
  summary: IncrementalScanRefreshSnapshot,
) {
  if (summary.insertedEntries <= 0) {
    return false;
  }

  return (
    buildRefreshSignature(lastAppliedSnapshot) !== buildRefreshSignature(summary)
  );
}

function buildRefreshSignature(
  snapshot: IncrementalScanRefreshSnapshot | null,
) {
  if (!snapshot || snapshot.insertedEntries <= 0) {
    return null;
  }

  return `${snapshot.scannedFiles}:${snapshot.insertedEntries}`;
}
