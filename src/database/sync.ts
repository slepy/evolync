import { synchronize } from "@nozbe/watermelondb/sync";
import { database, resetLocalDatabase } from "./index";
import { resendPendingJoinRequestsOnce } from "./resendJoinRequests";
import { withVariantProducts } from "./pushVariantProducts";
import { restoreSnapshot, validateRestoreSnapshot } from "./restoreSnapshot";

// Import supabase using require to avoid Metro bundler issues
const { supabase } = require("@/config/supabase");
const AsyncStorage = require("@react-native-async-storage/async-storage").default;
const RESTORE_PENDING_KEY = "@evolync:restorePendingUser";

// Get Supabase config for API calls
const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

// Debug: Log if env vars are missing
if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  console.error("[SYNC] Missing environment variables:", {
    SUPABASE_URL: !!SUPABASE_URL,
    SUPABASE_ANON_KEY: !!SUPABASE_ANON_KEY,
  });
}

/**
 * WatermelonDB Sync Configuration
 *
 * Implements offline-first synchronization between local WatermelonDB and Supabase.
 *
 * Architecture:
 * 1. All changes are made to local database first
 * 2. Sync process pushes local changes to Supabase
 * 3. Sync process pulls remote changes from Supabase
 * 4. "Last write wins" conflict resolution
 *
 * Sync triggers:
 * - On app launch (after authentication)
 * - When device comes online
 * - Manual trigger by user
 * - Periodic background sync (optional)
 */

export interface SyncResult {
  success: boolean;
  error?: string;
  recoveryRequired?: boolean;
  timestamp: number;
}

/**
 * One-time repair (2026-10-29). An organization owner's sync pulled only their
 * own organization, so the schools they train in as a student never reached
 * the device (no payments, attendance or orders there). The server now pulls
 * them incrementally; the first sync after the update asks for their existing
 * rows in full. Done once the server confirms it.
 */
const FULL_MEMBER_PULL_KEY = "fullMemberPull20261029";

// Sync lock to prevent concurrent synchronization
let isSyncing = false;
let syncPromise: Promise<SyncResult> | null = null;

export interface SyncOptions {
  /** Skip pulling organizations from server (used when organizations are preserved locally) */
  skipOrganizations?: boolean;
}

/**
 * Performs full database synchronization
 * Uses a lock to prevent concurrent sync operations
 *
 * @param options - Sync options
 * @returns Promise<SyncResult> - Result of sync operation
 */
export async function sync(options: SyncOptions = {}): Promise<SyncResult> {
  // If already syncing, return the existing promise
  if (isSyncing && syncPromise) {
    console.log(
      "[SYNC] Sync already in progress, waiting for existing sync...",
    );
    return syncPromise;
  }

  isSyncing = true;
  syncPromise = performSync(options);

  try {
    return await syncPromise;
  } finally {
    isSyncing = false;
    syncPromise = null;
  }
}

/**
 * Internal sync implementation
 */
async function performSync(options: SyncOptions = {}): Promise<SyncResult> {
  try {
    // Get current session - try cached first, then refresh if token is expired or missing
    let { data: { session }, error: sessionError } = await supabase.auth.getSession();

    if (sessionError) {
      return {
        success: false,
        error: `Session error: ${sessionError.message}`,
        timestamp: Date.now(),
      };
    }

    if (!session) {
      return {
        success: false,
        error: "No active session",
        timestamp: Date.now(),
      };
    }

    // A failed/interrupted server-authoritative restore must never silently
    // fall back to uploading the local changes the user chose to discard.
    if (await AsyncStorage.getItem(RESTORE_PENDING_KEY) === session.user.id) {
      return { success: false, recoveryRequired: true, error: t("syncRestorePending"), timestamp: Date.now() };
    }

    // Refresh token if it has expired or is about to expire (within 60 seconds)
    const expiresAt = session.expires_at ?? 0;
    const nowSeconds = Math.floor(Date.now() / 1000);
    if (expiresAt - nowSeconds < 60) {
      console.log("[SYNC] Access token expired or expiring soon, refreshing...");
      const { data: refreshData, error: refreshError } = await supabase.auth.refreshSession();
      if (refreshError || !refreshData.session) {
        return {
          success: false,
          error: `Token refresh failed: ${refreshError?.message ?? "No session after refresh"}`,
          timestamp: Date.now(),
        };
      }
      session = refreshData.session;
    }

    // Requests dropped before the server had their status column: push them again (once).
    await resendPendingJoinRequestsOnce(session.user.id).catch((error) =>
      console.warn("[SYNC] Join request repair failed:", error),
    );

    const syncTimestamp = Date.now();

    const fullMemberPull = !(await database.localStorage.get(FULL_MEMBER_PULL_KEY));
    let fullMemberPulled = false;

    await synchronize({
      database,
      // Lets a device that gains a table through a schema migration (e.g.
      // notifications at v19) receive that table's existing rows on its next pull.
      migrationsEnabledAtVersion: 18,
      pullChanges: async ({ lastPulledAt, migration }) => {
        const url = `${SUPABASE_URL}/functions/v1/sync`;
        console.log(
          "[SYNC] pullChanges called with lastPulledAt:",
          lastPulledAt,
          "URL:",
          url,
        );

        // Note: We pass empty changes during pull to get remote data
        const body = {
          changes: {},
          lastPulledAt: lastPulledAt || 0,
          migration: migration ?? null,
          fullMemberPull,
        };

        const response = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
            apikey: SUPABASE_ANON_KEY!,
          },
          body: JSON.stringify(body),
        });

        if (!response.ok) {
          const error = await response.text();
          console.error(
            "[SYNC] Pull failed with status",
            response.status,
            ":",
            error,
          );
          throw new Error(`Sync pull failed (${response.status}): ${error}`);
        }

        const result = await response.json();
        if (result.fullMemberPull) fullMemberPulled = true;

        // Debug: Log all table sync results
        const tableNames = Object.keys(result.changes || {});
        const summary: Record<string, { c: number; u: number; d: number }> = {};
        for (const table of tableNames) {
          const tc = result.changes[table];
          if (tc?.created?.length || tc?.updated?.length || tc?.deleted?.length) {
            summary[table] = {
              c: tc.created?.length || 0,
              u: tc.updated?.length || 0,
              d: tc.deleted?.length || 0,
            };
          }
        }
        console.log("[SYNC] Pull response tables with data:", JSON.stringify(summary));
        console.log("[SYNC] All tables in response:", tableNames.join(", "));

        // Filter out organizations if skipOrganizations option is set
        // This is used during resetAndSync when organizations are preserved locally
        let changes = result.changes;
        if (options.skipOrganizations && changes?.organizations) {
          console.log("[SYNC] Skipping organizations (preserved locally)");
          delete changes.organizations;
        }

        return {
          changes,
          timestamp: result.timestamp,
        };
      },

      pushChanges: async ({ changes, lastPulledAt }) => {
        const url = `${SUPABASE_URL}/functions/v1/sync`;

        // Log what we're pushing
        const changesAny = changes as any;
        console.log(
          "[SYNC] pushChanges called with changes:",
          JSON.stringify({
            school_members: changesAny.school_members?.created?.length || 0,
            orders: changesAny.orders?.created?.length || 0,
            payment_records: changesAny.payment_records?.created?.length || 0,
            attendance_records: changesAny.attendance_records?.created?.length || 0,
            taggables_created: changesAny.taggables?.created?.length || 0,
            taggables_updated: changesAny.taggables?.updated?.length || 0,
            taggables_deleted: changesAny.taggables?.deleted?.length || 0,
            taggables_deleted_ids: changesAny.taggables?.deleted || [],
          }),
        );

        const body = {
          changes: await withVariantProducts(changes),
          lastPulledAt: lastPulledAt || 0,
        };

        const response = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
            apikey: SUPABASE_ANON_KEY!,
          },
          body: JSON.stringify(body),
        });

        if (!response.ok) {
          const error = await response.text();
          console.error("[SYNC] Push failed:", error);
          throw new Error(`Sync push failed: ${error}`);
        }

        await response.json();

        // pushChanges should not return anything (void)
        // Pull happens separately in pullChanges
      },

      // Conflict resolution: last write wins (based on updated_at timestamp)
      // WatermelonDB handles this automatically by comparing timestamps
    });

    if (fullMemberPulled) await database.localStorage.set(FULL_MEMBER_PULL_KEY, true);

    return {
      success: true,
      timestamp: syncTimestamp,
    };
  } catch (error) {
    // Log full error for debugging
    console.error("[SYNC] Sync error:", error);

    // Extract error message from various error types
    let errorMessage = "Unknown error";
    if (error instanceof Error) {
      errorMessage = error.message;
    } else if (typeof error === "string") {
      errorMessage = error;
    } else if (error && typeof error === "object") {
      errorMessage = JSON.stringify(error);
    }

    return {
      success: false,
      error: errorMessage,
      timestamp: Date.now(),
    };
  }
}

/**
 * Check if sync is currently in progress
 */
export function isSyncInProgress(): boolean {
  return isSyncing;
}

/**
 * Check if sync is needed based on last sync time
 *
 * @param lastSyncTime - Last successful sync timestamp
 * @param intervalMinutes - Minimum interval between syncs (default: 5 minutes)
 * @returns boolean - True if sync should be performed
 */
export function shouldSync(
  lastSyncTime: number | null,
  intervalMinutes: number = 5,
): boolean {
  if (!lastSyncTime) return true;

  const now = Date.now();
  const elapsed = now - lastSyncTime;
  const intervalMs = intervalMinutes * 60 * 1000;

  return elapsed >= intervalMs;
}

/** Tables the server still sends but the app no longer has (safe to drop from a restore). */
const LEGACY_SERVER_TABLES = ["step_techniques"];

/**
 * Server-authoritative restore: download and validate first, then unmount
 * observers through beforeReset, clear WatermelonDB and import without a push.
 * Auth/SecureStore is not reset. Never call while database screens are mounted.
 *
 * WARNING: All local-only data and unsent changes are intentionally discarded.
 * An import/storage failure after reset may require another restore.
 */
export async function fullResync(beforeReset: () => Promise<void>): Promise<SyncResult> {
  // Reserve the same lock as normal sync BEFORE the first await. Never push
  // pending device changes as part of a server-authoritative restore.
  if (isSyncing) {
    return { success: false, error: "Sync already in progress", timestamp: Date.now() };
  }
  isSyncing = true;
  syncPromise = (async (): Promise<SyncResult> => {
    let markerSet = false;
    try {
      let restoredAt = Date.now();
      let userId = "";
      await restoreSnapshot({
        download: async () => {
          let { data: { session }, error } = await supabase.auth.getSession();
          if (error || !session) throw new Error("No active session");
          userId = session.user.id;
          if ((session.expires_at ?? 0) * 1000 < Date.now() + 60_000) {
            const refreshed = await supabase.auth.refreshSession();
            if (refreshed.error || !refreshed.data.session) throw new Error("Session refresh failed");
            session = refreshed.data.session;
          }
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 60_000);
          try {
            const response = await fetch(`${SUPABASE_URL}/functions/v1/sync`, {
              method: "POST",
              signal: controller.signal,
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${session.access_token}`,
                apikey: SUPABASE_ANON_KEY!,
              },
              body: JSON.stringify({ changes: {}, lastPulledAt: 0, fullMemberPull: true, restoreSnapshot: true }),
            });
            if (!response.ok) throw new Error(`Snapshot download failed (${response.status}): ${await response.text()}`);
            const snapshot = validateRestoreSnapshot(await response.json());
            // The server still pulls tables this app dropped from its schema; ignore
            // them instead of blocking the restore. A genuinely new table still stops it.
            for (const table of LEGACY_SERVER_TABLES) {
              if (!database.schema.tables[table]) delete (snapshot.changes as Record<string, unknown>)[table];
            }
            const unsupported = Object.keys(snapshot.changes).filter((table) => !database.schema.tables[table]);
            if (unsupported.length > 0) {
              throw new Error(`Server snapshot contains an unsupported table (${unsupported.join(", ")}); update the app first`);
            }
            return snapshot;
          } finally {
            clearTimeout(timeout);
          }
        },
        prepare: async () => {
          const { data: { session } } = await supabase.auth.getSession();
          if (session?.user.id !== userId) throw new Error("Session changed during restore");
          // The caller unmounts database observers and blocks editing first.
          await beforeReset();
          const current = await supabase.auth.getSession();
          if (current.data.session?.user.id !== userId) throw new Error("Session changed during restore");
          // Only from here local data is about to be destroyed, so only now must
          // a failure force a restore retry. Download/validation/offline failures
          // above leave local data intact and normal sync keeps working. Outside
          // WatermelonDB: survives its reset and an app restart; scoped to the
          // account so another account can still sync after sign-out.
          await AsyncStorage.setItem(RESTORE_PENDING_KEY, userId);
          markerSet = true;
        },
        reset: resetLocalDatabase,
        apply: async (snapshot) => {
          await synchronize({ database, pullChanges: async () => snapshot });
          restoredAt = snapshot.timestamp;
          await database.localStorage.set(FULL_MEMBER_PULL_KEY, true);
          await AsyncStorage.removeItem(RESTORE_PENDING_KEY);
        },
      });
      return { success: true, timestamp: restoredAt };
    } catch (error) {
      console.error("[SYNC] Full resync error:", error);
      return {
        success: false,
        recoveryRequired: markerSet,
        error: error instanceof Error ? error.message : "Unknown error",
        timestamp: Date.now(),
      };
    }
  })();
  try {
    return await syncPromise;
  } finally {
    isSyncing = false;
    syncPromise = null;
  }
}
