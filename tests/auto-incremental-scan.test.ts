import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { shouldRefreshAfterIncrementalScan } from "@/lib/auto-incremental-scan";

describe("shouldRefreshAfterIncrementalScan", () => {
  it("does not refresh when a scan inserts no new rows", () => {
    assert.equal(
      shouldRefreshAfterIncrementalScan(null, {
        scannedFiles: 3,
        insertedEntries: 0,
      }),
      false,
    );
  });
});
