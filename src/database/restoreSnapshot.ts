import type { SyncDatabaseChangeSet } from "@nozbe/watermelondb/sync";

/** Validate the download before allowing any destructive local operation. */
export function validateRestoreSnapshot(value: any): {
  changes: SyncDatabaseChangeSet;
  timestamp: number;
} {
  if (!value || value.restoreSnapshotVersion !== 1 || !Number.isFinite(value.timestamp) || value.timestamp <= 0 ||
      !value.changes || typeof value.changes !== "object" ||
      !value.changes.organizations || !value.changes.school_members) {
    throw new Error("Invalid server snapshot");
  }
  for (const rows of Object.values(value.changes) as any[]) {
    if (!rows || !Array.isArray(rows.created) || !Array.isArray(rows.updated) ||
        !Array.isArray(rows.deleted) ||
        [...rows.created, ...rows.updated].some((row) => !row || typeof row.id !== "string") ||
        rows.deleted.some((id: unknown) => typeof id !== "string")) {
      throw new Error("Invalid server snapshot records");
    }
  }
  return { changes: value.changes, timestamp: value.timestamp };
}

/** Download/validation failures leave local data and mounted screens untouched. */
export async function restoreSnapshot<T>(steps: {
  download: () => Promise<T>;
  prepare: () => Promise<void>;
  reset: () => Promise<void>;
  apply: (snapshot: T) => Promise<void>;
}): Promise<void> {
  const snapshot = await steps.download();
  await steps.prepare();
  await steps.reset();
  await steps.apply(snapshot);
}
