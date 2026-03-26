"use client";

import { startTransition, useEffect, useRef } from "react";

import { useRouter } from "next/navigation";
import { scanLogsIncrementally } from "@/app/actions";
import {
  shouldRefreshAfterIncrementalScan,
  buildRefreshSnapshot,
  type IncrementalScanRefreshSnapshot,
} from "@/lib/auto-incremental-scan";

type AutoIncrementalScanProps = {
  enabled: boolean;
  intervalMs?: number;
};

export function AutoIncrementalScan({
  enabled,
  intervalMs = 3000,
}: AutoIncrementalScanProps) {
  const router = useRouter();
  const inFlightRef = useRef(false);
  const lastAppliedSnapshotRef =
    useRef<IncrementalScanRefreshSnapshot | null>(null);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    let disposed = false;

    const tick = async () => {
      if (
        disposed ||
        inFlightRef.current ||
        document.visibilityState === "hidden"
      ) {
        return;
      }

      inFlightRef.current = true;

      try {
        const summary = await scanLogsIncrementally();

        if (
          !disposed &&
          shouldRefreshAfterIncrementalScan(
            lastAppliedSnapshotRef.current,
            {
              scannedFiles: summary.scannedFiles,
              insertedEntries: summary.insertedEntries,
            },
          )
        ) {
          lastAppliedSnapshotRef.current = buildRefreshSnapshot(
            lastAppliedSnapshotRef.current,
            {
              scannedFiles: summary.scannedFiles,
              insertedEntries: summary.insertedEntries,
            },
          );
          startTransition(() => {
            router.refresh();
          });
        }
      } finally {
        inFlightRef.current = false;
      }
    };

    void tick();

    const timer = window.setInterval(() => {
      void tick();
    }, intervalMs);

    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [enabled, intervalMs, router]);

  return null;
}
