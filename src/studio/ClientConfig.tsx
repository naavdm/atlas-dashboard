import { useState, useRef } from "react";
import { Clipboard, Check, ArrowUpRight } from "lucide-react";
import {
  assistantNames,
  clientConfig,
  guides,
  type Client,
  type ProjectContext,
} from "@shared/assistant-client";

type Props = { forAssistant?: Client; project?: ProjectContext };
export function ClientConfig({ forAssistant, project }: Props) {
  const [picked, choose] = useState<Client>("Another assistant");
  const [folder, path] = useState("");
  const [copied, mark] = useState("");
  const [fallback, select] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const active = forAssistant ?? picked;
  const guide = guides[active];
  const text = clientConfig(active, folder, project);
  const token = active + "@" + text;
  async function copy() {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      mark(token);
      select(false);
    } catch {
      input.current?.focus();
      input.current?.select();
      select(true);
    }
  }
  return (
    <div className="st-stack az-client">
      {!forAssistant && (
        <label>
          Assistant
          <select
            value={active}
            onChange={(e) => {
              choose(e.target.value as Client);
              select(false);
              mark("");
            }}
          >
            {assistantNames.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
        </label>
      )}
      <label>
        Folder containing {project ? "both downloads" : "atlas-mcp.mjs"}
        <input
          placeholder="C:/Atlas or /home/me/Atlas"
          spellCheck={false}
          autoCorrect="off"
          autoComplete="off"
          autoCapitalize="off"
          maxLength={501}
          value={folder}
          aria-invalid={!text}
          onChange={(e) => {
            path(e.target.value);
            select(false);
            mark("");
          }}
        />
      </label>
      {!text && (
        <small role="alert" className="st-warn">
          Enter a full local folder path without quotes, variables or a filename.
        </small>
      )}
      {text && (
        <>
          <p>
            {guide.location} Merge with existing entries.{" "}
            {folder.trim()
              ? "This path stays in this window until you copy it."
              : "Replace /absolute/path with the download folder."}
          </p>
          <label>
            {folder.trim() ? "Client configuration" : "Example client configuration"}
            <textarea
              ref={input}
              readOnly
              rows={Math.min(10, text.split("\n").length + 2)}
              spellCheck={false}
              autoComplete="off"
              value={text}
              onFocus={(e) => e.target.select()}
            />
          </label>
          <div className="st-tools">
            <button type="button" className="st-btn" onClick={() => void copy()}>
              {copied === token ? <Check size={15} /> : <Clipboard size={15} />}
              {copied === token ? "Copied" : (folder.trim() ? "Copy " : "Copy example · ") + guide.format}
            </button>
            {guide.docs && (
              <a className="st-link" href={guide.docs} target="_blank" rel="noopener noreferrer">
                {active} instructions <ArrowUpRight size={14} aria-hidden />
              </a>
            )}
          </div>
          {fallback && <small role="status">Copy the selected configuration manually.</small>}
          <small>{guide.verify} Remove the server entry and restart the client to disconnect.</small>
        </>
      )}
    </div>
  );
}
