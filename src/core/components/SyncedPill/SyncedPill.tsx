import { useStore } from "@/store";
import { useRef } from "react";
import { confirmAction, showError } from "@/core/utils/confirmAction";
import { showSyncErrorReport } from "@/core/utils/diagnostics";
import { resolveSyncPillStatus } from "./syncPillStatus";
import { SyncedPillView } from "./SyncedPillView";

/**
 * `SyncedPillView` fed from the app's sync state; tap forces a sync. After a
 * failed sync a tap first shows why (shareable, with Retry).
 */
export function SyncedPill() {
  const sync = useStore((s) => s.sync);
  const performSync = useStore((s) => s.performSync);
  const restoreFromServer = useStore((s) => s.restoreFromServer);
  const restorePending = useStore((s) => s.restorePending);
  const confirming = useRef(false);
  const status = resolveSyncPillStatus(sync);
  const retry = () => performSync(true).catch(console.error);

  const confirmRestore = () => {
    if (confirming.current) return;
    const current = useStore.getState();
    if (!current.sync.isOnline || current.sync.isSyncing) {
      showError(t("syncRestoreUnavailable"));
      return;
    }
    confirmAction(t("syncRestoreTitle"), t("syncRestoreMessage"), t("syncRestoreConfirm"), () => {
      if (confirming.current) return;
      confirming.current = true;
      restoreFromServer().then((result) => {
        if (!result.success) showError(t("syncRestoreFailed", { error: result.error }));
      }).catch((error) => showError(t("syncRestoreFailed", { error: String(error) })))
        .finally(() => { confirming.current = false; });
    });
  };

  return (
    <SyncedPillView
      status={status}
      onLongPress={confirmRestore}
      onPress={() =>
        restorePending ? confirmRestore() : status === "error" && sync.lastSyncError
          ? showSyncErrorReport(sync.lastSyncError, retry)
          : retry()
      }
    />
  );
}
