import { TrashButton } from "@/core/components";
import TrainingSession from "@/database/models/TrainingSession";
import { LoadingScreen } from "@/core/components";
import { useLeaveScreen } from "@/core/hooks/useLeaveScreen";
import { confirmDelete } from "@/core/utils/confirmDelete";
import React, { useEffect, useState } from "react";
import { useAttendance } from "../hooks/useAttendance";
import { TrainingSessionRepository } from "../repositories";
import { deleteTrainingSession } from "../services";
import { dateLocaleTag, formatSessionShort } from "../sessionList";
import { nextStatus } from "./sessionRow";
import { AttendanceSessionBody } from "./AttendanceSessionBody";

interface AttendanceSessionScreenProps {
  schoolId: string;
  sessionId: string;
  /** After Save or Delete: to the school's sessions (13A), whatever screen opened this one. */
  onSaved: () => void;
}

/** Session details (13B): tap a status to change it; Save appears after a change; the trash deletes the session. */
export const AttendanceSessionScreen: React.FC<AttendanceSessionScreenProps> = ({ schoolId, sessionId, onSaved }) => {
  const [session, setSession] = useState<TrainingSession | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const { attendanceList, isLoading, isSaving, error, toggleStatus, saveAll, runAndLeave } = useAttendance(
    sessionId,
    schoolId,
  );
  // Save / Delete leave the screen: it stays as it was until it is gone (Android black screen).
  const { leaving, leave, hold } = useLeaveScreen();

  useEffect(() => {
    const subscription = TrainingSessionRepository.observeById(sessionId).subscribe({
      next: setSession,
      error: (err: Error) => console.error("[AttendanceSessionScreen] Load session error:", err),
    });
    return () => subscription.unsubscribe();
  }, [sessionId]);

  const changed = attendanceList.some((item) => item.record && item.status !== item.record.status);

  const handleSave = () =>
    leave(saveAll, onSaved).catch(() => {
      // The hook keeps the error, shown above the button.
    });

  const handleDelete = () =>
    confirmDelete(t("attendanceDeleteTitle"), t("attendanceDeleteMessage"), async () => {
      setDeleteError(null);
      try {
        await leave(() => runAndLeave(() => deleteTrainingSession(sessionId)), onSaved);
      } catch (err) {
        console.error("[AttendanceSessionScreen] Delete error:", err);
        setDeleteError(t("errorDeleteFailed"));
      }
    });

  if (isLoading || !session) return hold(<LoadingScreen />);

  return hold(
    <AttendanceSessionBody
      title={formatSessionShort(session.sessionDate, dateLocaleTag(t("locale")))}
      rows={attendanceList}
      onToggle={(memberId) => {
        const item = attendanceList.find((i) => i.member.id === memberId);
        if (item) toggleStatus(memberId, nextStatus(item.status));
      }}
      buttonLabel={t("save")}
      // Saved records change in place: keep Save (with its spinner) until the screen is gone.
      showButton={changed || isSaving}
      onSubmit={handleSave}
      isSaving={isSaving || leaving}
      error={deleteError ?? error}
      headerAction={
        <TrashButton label={t("attendanceDeleteTitle")} onPress={handleDelete} disabled={isSaving || leaving} />
      }
    />
  );
};
