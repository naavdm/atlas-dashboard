import { useState, useRef } from "react";
import { Check, Clipboard, Download } from "lucide-react";
import { type ApiReader, recorderName, recordingFile } from "@shared/api-recording";
import { credentialText } from "@shared/credential-text";
import { Segments } from "./ui";
import { openGuide } from "./Guide";
import { download } from "./analytics";

const readings = {
  openai: "a final Responses or Chat Completions result",
  anthropic: "a final Messages result",
  gemini: "a GenerateContent result with usageMetadata",
  openrouterFile: "the generation details object with native token counts",
};

function RecordingSteps({ source }: { source: ApiReader }) {
  const [project, setProject] = useState("");
  const [state, setState] = useState<"idle" | "fetching" | "downloaded" | "error">("idle");
  const [copied, mark] = useState("");
  const [fallback, select] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const file = "atlas-usage.mjs";
  const label = project.trim();
  const invalid = credentialText(project) || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(project);
  const tags = label && !invalid ? ", " + JSON.stringify({ project: label }).replaceAll("<", "\\u003c") : "";
  const code =
    'import { recordUsage } from "./' +
    file +
    '";\n\nawait recordUsage("' +
    recorderName(source) +
    '", response' +
    tags +
    ");";
  async function getRecorder() {
    setState("fetching");
    try {
      const result = await fetch("/" + file, { cache: "no-store", signal: AbortSignal.timeout(15000) });
      if (!result.ok || !result.headers.get("content-type")?.startsWith("text/plain")) throw Error();
      const contents = await result.text();
      if (!contents.startsWith("/*! Atlas Dashboard usage recorder\n")) throw Error();
      download(file, new Blob([contents], { type: "text/plain" }));
      setState("downloaded");
    } catch {
      setState("error");
    }
  }
  async function copy() {
    if (invalid) return;
    try {
      await navigator.clipboard.writeText(code);
      mark(code);
      select(false);
    } catch {
      input.current?.focus();
      input.current?.select();
      select(true);
    }
  }
  return (
    <div className="st-stack az-client">
      <strong>Record from your own Node.js app</strong>
      <small>
        Use Node 22.16 or later on this computer. The helper records counters and chosen labels locally. It
        needs no API key and makes no requests.
      </small>
      <button
        className="st-btn"
        type="button"
        onClick={() => void getRecorder()}
        disabled={state === "fetching"}
      >
        <Download size={15} aria-hidden />
        {state === "fetching" ? "Preparing…" : "Download recorder"}
      </button>
      {state === "error" && (
        <small role="alert" className="st-warn">
          Couldn’t load the helper from Atlas. Try downloading it again.
        </small>
      )}
      {state === "downloaded" && <small role="status">Check your downloads for {file}.</small>}
      <small>
        Put <code>{file}</code> beside your server module. After a successful call, replace{" "}
        <code>response</code> with {readings[source]}.
      </small>
      <label>
        Project label · optional
        <input
          maxLength={48}
          value={project}
          autoComplete="off"
          aria-invalid={invalid}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              if (!invalid) input.current?.focus();
            }
          }}
          onChange={(event) => {
            setProject(event.target.value);
            select(false);
            mark("");
          }}
        />
      </label>
      {invalid && (
        <small role="alert" className="st-warn">
          Use a short project name without credentials or hidden characters.
        </small>
      )}
      <textarea
        ref={input}
        aria-label="Node recorder example"
        value={code}
        readOnly
        rows={5}
        spellCheck={false}
        onFocus={(e) => e.currentTarget.select()}
      />
      <div className="st-tools">
        <button type="button" className="st-btn" onClick={() => void copy()} disabled={invalid}>
          {copied === code ? <Check size={15} aria-hidden /> : <Clipboard size={15} aria-hidden />}
          {copied === code ? "Copied" : "Copy example"}
        </button>
        {fallback && <small role="status">Copy the selected code manually.</small>}
      </div>
      <small>
        The label in the example applies to future calls in your code. It won’t change existing records.
      </small>
      <small>
        Use a normal app response. Then check the recording here. Atlas reads up to 10,000 recent responses
        from <code>.atlas-usage/recordings/{recordingFile(source)}</code> in your home folder.
      </small>
      <small>
        Disconnecting stops Atlas reading the file. Remove the helper call in your app to stop recording.
      </small>
    </div>
  );
}

export function ApiRecording({
  source,
  target,
  select,
  exportUsed,
  recorderUsed,
  note,
}: {
  source: ApiReader;
  target: string;
  select?: (target: string) => void;
  exportUsed: boolean;
  recorderUsed: boolean;
  note: string;
}) {
  const recording = target === "recorder";
  return (
    <>
      {select && !exportUsed && !recorderUsed && (
        <Segments
          label="Read usage from"
          values={{ export: "JSON file", recorder: "Node.js app" }}
          value={recording ? "recorder" : "export"}
          select={(choice) => select(choice === "export" ? "" : choice)}
        />
      )}
      {select && (exportUsed || recorderUsed) && (
        <small>
          {exportUsed ? "JSON file" : "Node.js recorder"} already connected. This adds a separate reader.
        </small>
      )}
      {recording ? (
        <RecordingSteps source={source} />
      ) : (
        <>
          <p>{note}</p>
          <small>
            Local only · Up to 5,000 responses and 8 MB. Refresh replaces the current view. For project
            matching, put <code>project</code> or <code>session</code> next to <code>response</code>.
          </small>
        </>
      )}
      <button type="button" className="st-link" onClick={() => openGuide("usage")}>
        Open usage file guide
      </button>
    </>
  );
}
