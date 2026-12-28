import { useState, useEffect } from "react";
import { Modal } from "./ui";

// Show one recoverable warning, including when a download originates
// inside another dialog. No exported text travels with the event.
export function ExportWarning() {
  const [blocked, show] = useState(false);
  useEffect(() => {
    const reveal = () => show(true);
    window.addEventListener("atlas-export-blocked", reveal);
    return () => window.removeEventListener("atlas-export-blocked", reveal);
  }, []);
  if (!blocked) return null;
  return (
    <Modal compact title="Check private information" close={() => show(false)}>
      <div className="st-stack">
        <p>Atlas stopped this download because it looks like it includes a credential.</p>
        <small>
          Remove keys, sign-in links or passwords from the selected records. For a private workspace copy, use
          an encrypted export in Settings.
        </small>
        <div className="st-tools">
          <button className="st-btn primary" onClick={() => show(false)}>
            Back to review
          </button>
        </div>
      </div>
    </Modal>
  );
}
