import { useRef, useState } from "react";
import { Check, Copy, FileInput, ShieldCheck } from "lucide-react";
import { credentialWarning } from "@shared/credential-text";
import type { ProjectWeek } from "../lib/project-week";
import { projectInstructions } from "../lib/project-instructions";
import { dayLabel, useStudio } from "./state";
import { Modal, Segments } from "./ui";
import { ProjectCompanion, type CompanionProps } from "./ProjectCompanion";
import "./project-week.css";

export function ProjectAssistant({
  week,
  close,
  importReport,
  ...props
}: CompanionProps & { week?: ProjectWeek; close: () => void; importReport: () => void }) {
  const { workspace } = useStudio();
  const [mode, setMode] = useState<"report" | "mcp">("report");
  const [include, setInclude] = useState(false);
  const [result, mark] = useState<{ text: string; ok: boolean }>();
  const input = useRef<HTMLTextAreaElement>(null);
  const mcp = !workspace.preview && mode === "mcp";
  const text = projectInstructions(props.project.name, mcp ? "mcp" : "report", include ? week : undefined);
  async function copy() {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      mark({ text, ok: true });
    } catch {
      if (input.current?.value !== text) return;
      input.current.focus();
      input.current.select();
      mark({ text, ok: false });
    }
  }
  return (
    <Modal title="Track with AI" close={close} wide>
      <div className="st-stack pw-agent">
        <div className="pw-note">
          <ShieldCheck size={21} />
          <div>
            <strong>{props.project.name} · You approve every update</strong>
            <p>
              Use Approved report or Hybrid to count accepted updates. You can keep tracking work manually.
            </p>
          </div>
        </div>
        {!workspace.preview && (
          <Segments
            label="Report method"
            value={mode}
            select={(v) => {
              setMode(v);
              mark(undefined);
            }}
            values={{ report: "One-time report", mcp: "Automate with MCP" }}
          />
        )}
        {mcp ? (
          <>
            <div className="pw-steps">
              <section>
                <strong>1 · Save the rule below</strong>
                <p>
                  Copy it into your assistant’s project instructions. It asks for an update after each session
                  with meaningful changes.
                </p>
              </section>
              <section>
                <strong>2 · Connect your assistant</strong>
                <p>
                  Choose “Read and propose progress”. After the first proposal, connect the local feed and set
                  a refresh interval.
                </p>
                <ProjectCompanion {...props} />
              </section>
            </div>
          </>
        ) : (
          <p>
            Paste these instructions into your project chat in Codex, Claude Code, Hermes or another
            assistant. Import its JSON reply for review.
          </p>
        )}
        {workspace.preview && (
          <small>Local MCP automation is available in the desktop app and local launcher.</small>
        )}
        {week && !mcp && (
          <label className="st-check">
            <input
              type="checkbox"
              checked={include}
              onChange={(e) => {
                setInclude(e.target.checked);
                mark(undefined);
              }}
            />{" "}
            Include totals for {dayLabel(week.first)} – {dayLabel(week.last, true)} only
          </label>
        )}
        {text ? (
          <>
            <label>
              Instructions to share
              <textarea
                key={text}
                readOnly
                rows={7}
                ref={input}
                value={text}
                onFocus={(e) => e.target.select()}
              />
            </label>
            <small>
              Your assistant may share this text with its model provider. Atlas never runs a model for you.
            </small>
            <div className="st-actions">
              <button className="st-btn primary" onClick={() => void copy()}>
                {result?.text === text && result.ok ? <Check size={15} /> : <Copy size={15} />}Copy
                instructions
              </button>
              {!mcp && (
                <button className="st-btn" onClick={importReport}>
                  <FileInput size={15} />
                  Import reply
                </button>
              )}
              <span role="status">
                {result?.text === text && (result.ok ? "Copied" : "Text selected. Copy it manually.")}
              </span>
            </div>
          </>
        ) : (
          <p role="alert">{credentialWarning}</p>
        )}
      </div>
    </Modal>
  );
}
