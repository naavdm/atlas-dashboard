import { useEffect, useRef, useState } from "react";
import { Check, Clipboard, Download, FileUp, ShieldCheck } from "lucide-react";
import { parseProposal, setupPrompt, planBytes } from "@shared/setup-plan";
import { downloadMCP } from "../ProjectCompanion";
import { Fold } from "../ui";
import { assistantNames, type Draft } from "./suggestions";

const help = {
  Codex: "Open a fresh Codex chat and paste the prompt. No repository access is required.",
  "Claude Code": "Start Claude Code, paste the prompt and answer in the same conversation.",
  Hermes: "Send the prompt to your Hermes agent in a private conversation.",
  OpenClaw: "Paste the prompt into a private conversation with your OpenClaw agent.",
  "Another assistant": "Paste the prompt into your preferred chat or use the optional local MCP tools.",
};
import { ClientConfig } from "../ClientConfig";

export function AssistantProposal({
  draft,
  update,
  text,
  change,
}: {
  draft: Draft;
  update: (d: Partial<Draft>) => void;
  text: string;
  change: (v: string) => void;
}) {
  const [copied, mark] = useState(false),
    [fallback, show] = useState(false),
    [warning, warn] = useState("");
  const [busy, lock] = useState(false);
  const preview = document.documentElement.dataset.atlasPreview === "true";
  const request = useRef(0);
  useEffect(
    () => () => {
      request.current++;
    },
    [],
  );
  const prompt = setupPrompt(
    draft.aims.length ? { aims: draft.aims, tracking: draft.tracking, screen: draft.screen } : undefined,
  );
  async function copy() {
    try {
      await navigator.clipboard.writeText(prompt);
      mark(true);
      warn("");
    } catch {
      show(true);
      warn("Select the prompt below and copy it manually.");
    }
  }
  return (
    <div className="az-stack">
      <div className="az-chips" role="group" aria-label="Assistant">
        {assistantNames.map((a) => (
          <button
            type="button"
            className="az-chip"
            key={a}
            aria-pressed={draft.assistant === a}
            onClick={() => {
              update({ assistant: a });
              mark(false);
            }}
          >
            {a}
          </button>
        ))}
      </div>
      <div className="az-inset">
        <strong>1. Ask for a setup plan</strong>
        <p>{help[draft.assistant]}</p>
        <div className="st-tools">
          <button type="button" className="st-btn primary" onClick={() => void copy()}>
            {copied ? <Check size={16} /> : <Clipboard size={16} />}{" "}
            {copied ? "Prompt copied" : "Copy setup prompt"}
          </button>
          <button type="button" className="st-link" aria-expanded={fallback} onClick={() => show(!fallback)}>
            {fallback ? "Hide prompt" : "Read prompt"}
          </button>
        </div>
        {fallback && (
          <textarea
            readOnly
            aria-label="Setup prompt"
            rows={6}
            value={prompt}
            onFocus={(e) => e.target.select()}
          />
        )}
      </div>
      <div className="az-stack">
        <div className="az-between">
          <label htmlFor="az-proposal">
            <strong>2. Paste the reply</strong>
          </label>
          <label className="az-upload">
            <FileUp size={15} /> Open JSON
            <input
              type="file"
              accept=".json,application/json"
              onChange={async (e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = "";
                if (!file) return;
                const current = ++request.current;
                // A failed import must not discard a pasted response, local
                // edits or the items the owner has unchecked during review.
                const reject = (message: string) =>
                  warn(message + (text.trim() ? " Your previous reply is unchanged." : ""));
                if (file.size > planBytes) return reject("Choose a setup plan under 24 KB.");
                let raw: string;
                try {
                  raw = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
                } catch {
                  if (current === request.current)
                    reject("Use a UTF-8 JSON file or paste the reply instead.");
                  return;
                }
                if (current !== request.current) return;
                try {
                  parseProposal(raw);
                } catch (error) {
                  return reject((error as Error).message);
                }
                if (raw !== text) change(raw);
                warn("");
              }}
            />
          </label>
        </div>
        <textarea
          id="az-proposal"
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          rows={3}
          value={text}
          placeholder="Paste your assistant’s JSON here"
          onChange={(e) => {
            request.current++;
            change(e.target.value);
            warn("");
          }}
        />
        <small className="az-trust">
          <ShieldCheck size={16} />
          Your prompt contains setup choices and instructions only. Review every change in Atlas. Keep
          passwords and tokens out of the conversation.
        </small>
      </div>
      {preview ? (
        <small>
          The optional MCP helper is available in the local app. You can paste a setup plan here for review.
        </small>
      ) : (
        <Fold title="Use a local MCP client instead">
          <p>
            Download the helper and run it with Node.js 22.16 or later. Give your client the local file path
            and the single flag <code>--setup</code>. This mode can explain and validate plans. It cannot open
            your workspace or apply a change.
          </p>
          <button
            type="button"
            className="st-btn"
            disabled={busy}
            onClick={async () => {
              lock(true);
              warn("");
              try {
                await downloadMCP();
              } catch {
                warn("Couldn’t get the helper. Reconnect and try again.");
              } finally {
                lock(false);
              }
            }}
          >
            <Download size={15} /> Download setup helper
          </button>
          <ClientConfig forAssistant={draft.assistant} />
          <p>
            Ask your client to call <code>atlas_setup_guide</code>, then <code>atlas_validate_setup</code>.
            Paste the validated JSON above.
          </p>
        </Fold>
      )}
      {warning && (
        <p role="alert" className="st-warn">
          {warning}
        </p>
      )}
    </div>
  );
}
