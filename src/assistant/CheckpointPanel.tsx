import { useState } from "react";
import { activeJob, type Command, type Job, type Snapshot } from "./contracts";
import { followUp, workAdvice, workRows, workTime, successor, trail } from "./checkpoints";

type Props = {
  s: Snapshot;
  job: Job;
  canAct: boolean;
  write: (c: Command) => Promise<Snapshot>;
  jump: (id: string) => void;
};
const date = (j: Job) =>
  new Date(workTime(j)).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

export function WorkSummary({
  jobs,
  project,
  jump,
}: {
  jobs: Job[];
  project: string;
  jump: (id: string) => void;
}) {
  const all = workRows(jobs, project, "all");
  const running = all.filter(activeJob);
  const paused = all.filter((j) => j.status === "paused");
  const awaiting = all.filter((j) => followUp(j) && !successor(all, j));
  const results = workRows(jobs, project, "results");
  const attention =
    running.find((j) => j.status === "uncertain" || j.status === "waiting_for_approval") ?? running[0];
  return (
    <div data-atlas-review="work-summary" className="aa-work-summary" tabIndex={-1}>
      <small>
        Saved work · {running.length} open · {paused.length} paused · {awaiting.length} awaiting follow-up
      </small>
      {attention && (
        <p role="status">
          <b>
            {attention.name} · {attention.agent}
          </b>
          <br />
          {attention.status.replaceAll("_", " ")} · {date(attention)}
          <br />
          {workAdvice(attention)}
        </p>
      )}
      {!running.length && <p>No open runs in these receipts. Other work may still be running.</p>}
      <div className="aa-row">
        {attention && <button onClick={() => jump(attention.id)}>Open receipt</button>}
        {awaiting.length > 0 && <button onClick={() => jump(awaiting[0].id)}>Review follow-up</button>}
        {paused.length > 0 && <button onClick={() => jump(paused[0].id)}>Find paused draft</button>}
        {results.length > 0 && <button onClick={() => jump(results[0].id)}>Latest outcome</button>}
      </div>
    </div>
  );
}

export function Chapter({ job: j, s, jump }: Pick<Props, "job" | "s" | "jump">) {
  const [expanded, expand] = useState(false);
  const prior = trail(s.jobs, j);
  const latest = j.events.at(-1)?.split(" · ").slice(1).join(" · ");
  return (
    <div className="aa-checkpoint">
      <small>
        Checkpoint {prior.length + 1} · {date(j)}
      </small>
      {prior.length > 0 && (
        <details onToggle={(e) => expand(e.currentTarget.open)}>
          <summary>Earlier checkpoints · {prior.length}</summary>
          {expanded && (
            <>
              <small>Original goal</small>
              <p className="aa-prompt" dir="auto">
                {prior[0].prompt}
              </p>
              {prior.map((item, i) => (
                <div key={item.id}>
                  <button onClick={() => jump(item.id)}>
                    Checkpoint {i + 1} · {item.status}
                  </button>
                  {item.review && <p dir="auto">Your review · {item.review.note}</p>}
                </div>
              ))}
            </>
          )}
        </details>
      )}
      {j.deadline && activeJob(j) && (
        <p>Time limit · {new Date(j.deadline).toLocaleString()}. Check the receipt for the outcome.</p>
      )}
      {activeJob(j) && !j.codex && !j.browser && latest && <p dir="auto">{latest}</p>}
      {(j.status === "paused" ||
        j.status === "uncertain" ||
        j.status === "waiting_for_approval" ||
        (!!j.stopRequestedAt && activeJob(j))) && <p>{workAdvice(j)}</p>}
    </div>
  );
}

export function NextCheckpoint({ s, job: j, write, canAct, jump }: Props) {
  const [prompt, set] = useState("");
  const [minutes, limit] = useState(j.minutes || 30);
  const [saving, busy] = useState(false);
  if (!followUp(j)) return null;
  const later = successor(s.jobs, j);
  if (later)
    return (
      <button onClick={() => jump(later.id)}>Next checkpoint · {later.status.replaceAll("_", " ")}</button>
    );
  if (!canAct) return <p>Prepare the next checkpoint on the host.</p>;
  const p = s.brief.projects.find((p) => p.key === j.project && p.name === j.name);
  if (!p || p.parked) return <p>Check the original project and resume tracking before continuing.</p>;
  const timed = !j.browser && !j.codex;
  return (
    <details className="aa-checkpoint-form">
      <summary>Draft next checkpoint</summary>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!prompt.trim() || saving) return;
          busy(true);
          try {
            const next = await write({
              type: "draft",
              previous: j.id,
              project: j.project,
              prompt,
              minutes: timed ? minutes : 30,
              ...(j.browser ? { browser: j.browser.grant } : j.codex ? { thread: j.codex.thread } : {}),
            });
            const created = successor(next.jobs, j);
            if (created) jump(created.id);
          } catch {
            /* The shared request handler shows errors. Keep the text for correction. */
          } finally {
            busy(false);
          }
        }}
      >
        <p>
          Same destination · {j.codex?.title || j.browser?.title || j.agent}. Only the new message will be
          sent after approval.
        </p>
        <label>
          Next instruction
          <textarea
            dir="auto"
            maxLength={j.browser ? 3000 : 4000}
            value={prompt}
            onChange={(e) => set(e.target.value)}
            required
          />
        </label>
        {timed && (
          <label>
            Checkpoint minutes
            <input
              type="number"
              min={1}
              max={360}
              required
              value={minutes || ""}
              onChange={(e) => limit(+e.target.value)}
            />
          </label>
        )}
        <button disabled={saving || !prompt.trim()}>Save checkpoint draft</button>
      </form>
    </details>
  );
}
