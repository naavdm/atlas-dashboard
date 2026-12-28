import { useEffect, useState } from "react";
import { Check, Undo2 } from "lucide-react";
import { useStudio } from "./state";

// Keep the confirmation in the list header even when its task leaves the view.
// The caller signals success only after the workspace confirms the change.
export function useTaskFeedback() {
  const { prefs } = useStudio();
  const enabled = prefs.theme === "aurora";
  const [notice, setNotice] = useState<{ done: boolean; id: number } | null>(null);
  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(null), 1600);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  function confirmTask(done: boolean) {
    if (enabled) setNotice((last) => ({ done, id: (last?.id ?? 0) + 1 }));
  }

  return {
    confirming: enabled && !!notice,
    confirmTask,
    feedback: enabled && (
      <span className="task-feedback" role="status" aria-atomic="true">
        {notice && (
          <span key={notice.id}>
            {notice.done ? <Check size={15} aria-hidden /> : <Undo2 size={14} aria-hidden />}
            <span className="sr-only">Task </span>
            <span>{notice.done ? "Completed" : "Reopened"}</span>
          </span>
        )}
      </span>
    ),
  };
}
