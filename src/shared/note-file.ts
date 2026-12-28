import { credentialText, credentialWarning } from "./credential-text";
import type { Todo } from "./todos";

// One owner-selected file at a time. Never interpret markup or resolve embeds,
// local references, front matter or URLs. A title lives in the filename.
export const noteFileBytes = 125_000;
const normal = (s: string) => s.normalize("NFC").trim().replace(/\s+/gu, " ").toLowerCase();
export function decodeNote(name: string, raw: ArrayBuffer) {
  if (!/\.m(?:d|arkdown)$/i.test(name) || raw.byteLength > noteFileBytes)
    throw Error("Choose a Markdown file up to 125 KB.");
  let body: string;
  try {
    body = new TextDecoder("utf-8", { fatal: true }).decode(raw).replace(/\r\n?/g, "\n");
  } catch {
    throw Error("Choose a UTF-8 Markdown file.");
  }
  if (body.length > 30000 || /[\x00-\x08\x0b-\x1f\x7f]/.test(body))
    throw Error("Use up to 30,000 characters of plain Markdown text.");
  const title = name.replace(/\.m(?:d|arkdown)$/i, "").trim();
  if (credentialText(title) || credentialText(body)) throw Error(credentialWarning);
  if (!title || title.length > 100 || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(title))
    throw Error("Rename the file with a title of 1–100 characters.");
  return { title, body };
}
export function noteFilename(title: string) {
  let stem = title
    .normalize("NFC")
    .replace(/[<>:"/\\|?*\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/gu, "-")
    .trim()
    .replace(/^[.]+|[. ]+$/g, "");
  if (!stem) stem = "Note";
  if (/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(stem)) stem = "_" + stem;
  while (new TextEncoder().encode(stem).length > 224) stem = Array.from(stem).slice(0, -1).join("");
  return stem + ".md";
}
export function sameNote(
  a: { body: string; title: string; project: string },
  b: { body: string; title: string; project: string },
) {
  return (
    normal(a.project) === normal(b.project) &&
    normal(a.title) === normal(b.title) &&
    a.body.replace(/\r\n?/g, "\n") === b.body.replace(/\r\n?/g, "\n")
  );
}
// A plain list and a Markdown checklist use the same inert-text boundary.
// Skip YAML, code blocks and comments. Never resolve a reference or link.
export function* visibleLines(body: string) {
  let fence = "",
    metadata = false,
    comment = "";
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  for (const [index, line] of lines.entries()) {
    if (index === 0 && line.trim() === "---") {
      metadata = true;
      continue;
    }
    if (metadata) {
      if (/^(?:---|\.\.\.)\s*$/.test(line)) metadata = false;
      continue;
    }
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim())
        fence = "";
      continue;
    }
    if (comment) {
      if (line.includes(comment)) comment = "";
      continue;
    }
    if (marker) {
      fence = marker[1];
      continue;
    }
    if (/^(?: {4}|\t)/.test(line)) continue;
    const start = line.includes("<!--") ? "<!--" : line.includes("%%") ? "%%" : "";
    if (start) {
      const end = start === "<!--" ? "-->" : "%%";
      if (!line.slice(line.indexOf(start) + start.length).includes(end)) comment = end;
      continue;
    }
    yield line;
  }
}
export function noteChecks(body: string, project: string, tasks: Pick<Todo, "project" | "title">[]) {
  const seen = new Set(
    tasks.filter((t) => normal(t.project) === normal(project)).map((t) => normal(t.title)),
  );
  const items: string[] = [];
  let duplicates = 0,
    invalid = 0;
  for (const line of visibleLines(body)) {
    const check = /^ {0,3}(?:[-+*]|\d{1,9}[.)])[ \t]+\[ \][ \t]+(.+)$/.exec(line);
    if (!check) continue;
    const title = check[1].trim().replace(/[ \t]+/g, " ");
    if (!title || title.length > 160 || credentialText(title) || /[\x00-\x1f\x7f]/.test(title)) {
      invalid++;
      continue;
    }
    const id = normal(title);
    if (seen.has(id)) {
      duplicates++;
      continue;
    }
    seen.add(id);
    items.push(title);
  }
  return { items, duplicates, invalid };
}
