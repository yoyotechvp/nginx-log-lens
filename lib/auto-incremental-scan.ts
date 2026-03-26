export type IncrementalScanRefreshSnapshot = {
  totalInsertedEntries: number;
};

export function shouldRefreshAfterIncrementalScan(
  lastAppliedSnapshot: IncrementalScanRefreshSnapshot | null,
  summary: { scannedFiles: number; insertedEntries: number },
) {
  if (summary.insertedEntries <= 0) {
    return false;
  }

  const newTotal = (lastAppliedSnapshot?.totalInsertedEntries ?? 0) + summary.insertedEntries;
  const previousTotal = lastAppliedSnapshot?.totalInsertedEntries ?? 0;

  return newTotal !== previousTotal;
}

export function buildRefreshSnapshot(
  lastAppliedSnapshot: IncrementalScanRefreshSnapshot | null,
  summary: { scannedFiles: number; insertedEntries: number },
): IncrementalScanRefreshSnapshot {
  return {
    totalInsertedEntries: (lastAppliedSnapshot?.totalInsertedEntries ?? 0) + summary.insertedEntries,
  };
}
