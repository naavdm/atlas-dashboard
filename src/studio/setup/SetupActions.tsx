import { SlidersHorizontal, Sparkles } from "lucide-react";
import { useStudio } from "../state";
import { useDeviceChoices } from "./device";
import { findSetup } from "./saved-plan";

export function SetupActions({ compact = false }: { compact?: boolean }) {
  const { workspace, openSetup } = useStudio();
  const draft = useDeviceChoices(workspace.id, findSetup);
  const ai = (
    <button type="button" className="st-btn" aria-haspopup="dialog" onClick={() => openSetup("ai")}>
      <Sparkles size={16} /> Configure with AI
    </button>
  );
  if (compact) return ai;
  return (
    <div className="st-stack">
      <strong>Personalize your workspace</strong>
      <div className="st-tools">
        <button
          type="button"
          className="st-btn"
          aria-haspopup="dialog"
          onClick={() => openSetup(draft?.step === "assistant" ? "ai" : "guided")}
        >
          <SlidersHorizontal size={16} />
          {draft ? "Resume setup" : "Guided setup"}
        </button>
        {ai}
      </div>
    </div>
  );
}
