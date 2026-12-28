import type { Brief } from "./context";
import type { Command } from "./contracts";
import { requestedStanding, equivalent, type FocusRequest } from "../shared/project-focus";

export function focusDraft(
  brief: Brief,
  name: string,
  choice: FocusRequest,
): { error: string } | { command: Extract<Command, { type: "proposeFocus" }> } {
  const matches = brief.projects.filter((p) => p.name.toLowerCase() === name.trim().toLowerCase());
  if (matches.length !== 1) return { error: "Choose a single project by its exact name." };
  const p = matches[0];
  if (p.key.startsWith("name:")) return { error: "Save this project in Projects before changing its focus." };
  if (p.stage === "released" || p.value === 100)
    return { error: "This project is released or complete. Review it in Projects." };
  const next = requestedStanding(p, choice);
  if (!next || equivalent(p, next))
    return {
      error:
        choice === "resume"
          ? "This project is not paused."
          : choice === "pause"
            ? "This project is already paused."
            : "This priority is already set.",
    };
  return { command: { type: "proposeFocus", project: p.key, name: p.name, choice } };
}

// Match deliberate whole commands only. Chat, past quotes and document text
// are never approvals. Live speech supplies an exact project via the tool.
export const asksForFocus = (text: string) =>
  /^(?:show (?:me )?(?:my )?project focus|(?:what|which) (?:are my|projects are) (?:main|side|paused)(?: projects)?|(?:list|show)(?: me)?(?: my)? (?:main|side|paused) projects)[?.!]?$/i.test(
    text.trim(),
  );

export function focusIntent(text: string, brief: Brief, current: string) {
  const s = text
    .trim()
    .replace(/^please\s+/i, "")
    .replace(/[.!]$/, "")
    .trim();
  const change =
    /^make\s+(.+?)\s+(?:(?:one of my|a|an|my)\s+)?(main|side|normal|standard)(?:\s+projects?|\s+priority)$/i.exec(
      s,
    );
  const toggle = /^(pause|park|resume|unpause)\s+(?:tracking\s+(?:on|for)\s+)?(.+)$/i.exec(s);
  if (!change && !toggle) return;
  if (
    toggle &&
    !/tracking\s+(?:on|for)\s+/i.test(s) &&
    !brief.projects.some((p) => p.name.toLowerCase() === toggle[2].trim().toLowerCase()) &&
    !/^(this project)$/i.test(toggle[2])
  )
    return;
  const name = (change?.[1] ?? toggle![2]).trim(),
    choice = (change?.[2] ?? toggle![1]).toLowerCase();
  const here =
    /^(this|this project|it)$/i.test(name) &&
    !brief.projects.some((p) => p.name.toLowerCase() === name.toLowerCase());
  const project = here ? brief.projects.find((p) => p.key === current)?.name : name;
  if (!project) return { error: "Name the project you want to change." };
  return focusDraft(
    brief,
    project,
    choice === "normal"
      ? "standard"
      : choice === "park"
        ? "pause"
        : choice === "unpause"
          ? "resume"
          : (choice as FocusRequest),
  );
}
