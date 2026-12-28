import { validPassage } from "./passages";
import { z } from "zod";
import { credentialText } from "../shared/credential-text";
import { historyHeader, openBackup, protectBackup } from "../shared/backup-envelope";
import { line, visual, visualCount } from "./contracts";

// A private history file is deliberately separate from a portable workspace.
// Whitelist historical content, never a journal or live configuration object.
export const historyLimit = 64 * 1024 * 1024;
const key = z.string().max(64);
const at = z.int().nonnegative().max(8640000000000000);
const plain = (text: string) => !credentialText(text) && !/<\/?(?:think|analysis|reasoning)\b/i.test(text);
const topic = z.strictObject({ project: key, name: z.string().max(48).refine(plain).nullable() });
const image = z.strictObject({
  id: z.uuid(),
  data: z
    .string()
    .max(3500000)
    .startsWith("data:image/png;base64,")
    .refine((value) => {
      try {
        const data = value.slice("data:image/png;base64,".length);
        // Check the header, dimensions and final PNG chunk during the local
        // review as well as on the host. A bitmap is only rendered on demand.
        const head = atob(data.slice(0, 32));
        const size = new DataView(Uint8Array.from(head, (c) => c.charCodeAt(0)).buffer);
        if (head.length !== 24 || data.length < 60 || data.length % 4 || !/^[a-zA-Z0-9+/]+={0,2}$/.test(data))
          return false;
        const end = atob(data.slice(-24)).slice(-12);
        return (
          head.startsWith("\x89PNG\r\n\x1a\n\0\0\0\rIHDR") &&
          size.getUint32(16) > 0 &&
          size.getUint32(20) > 0 &&
          Math.max(size.getUint32(16), size.getUint32(20)) <= 2400 &&
          end === "\0\0\0\0IEND\xaeB\x60\x82"
        );
      } catch {
        return false;
      }
    }),
});
const historyFields = z.strictObject({
  format: z.literal("atlas-history/1"),
  saved: at,
  topics: z.array(topic).min(1).max(20512),
  lines: z.array(line).max(20000),
  visuals: z.array(visual).max(512),
  images: z.array(image).max(512),
});
export type HistoryFile = z.infer<typeof historyFields>;
const validAt = (stamp: number) => at.safeParse(stamp).success;
function intact(h: HistoryFile) {
  const groups = new Set(h.topics.map((t) => t.project));
  const pictures = new Set(h.images.map((i) => i.id));
  const assets = new Map(h.visuals.map((v) => [v.id, v]));
  const actual = new Set<string>();
  if (
    groups.size !== h.topics.length ||
    assets.size !== h.visuals.length ||
    pictures.size !== h.images.length ||
    new Set(h.lines.map((l) => l.id)).size !== h.lines.length
  )
    return false;
  for (const v of h.visuals) {
    actual.add(v.project);
    if (!v.project || !validAt(v.at) || !plain(v.content) || v.steps.some((s) => !plain(s.title)))
      return false;
    if (v.kind === "image" && !pictures.delete(v.id)) return false;
    if (v.kind !== "document" && v.content) return false;
    if ((v.kind === "image" || v.kind === "document") && v.steps.length) return false;
  }
  for (const l of h.lines) {
    actual.add(l.project);
    if (!plain(l.text) || !validAt(l.at)) return false;
    if (l.call && l.kind !== "user" && l.kind !== "atlas") return false;
    if (l.originCall && l.kind !== "decision" && l.kind !== "visual") return false;
    if (l.archive && l.archive.line >= l.archive.total) return false;
    if (l.frame) {
      const f = l.frame,
        v = assets.get(f.asset);
      if (
        !v ||
        v.project !== l.project ||
        (l.kind !== "decision" && l.kind !== "visual" && l.kind !== "user") ||
        (f.compare && (f.compare === f.asset || assets.get(f.compare)?.project !== l.project)) ||
        !validPassage(v, f.passage) ||
        !validPassage(f.compare ? assets.get(f.compare) : undefined, f.comparePassage) ||
        (f.step && f.step > visualCount(v))
      )
        return false;
    }
  }
  return !pictures.size && actual.size === groups.size && [...actual].every((k) => groups.has(k));
}
export const historyFile = historyFields.refine(intact);
export type Destination = { project: string; name: string | null; used: boolean };
export type Destinations = {
  displayName?: string;
  revision: number;
  targets: Destination[];
  sharing: boolean;
  busy: boolean;
};
export function linkable(t: HistoryFile["topics"][number]) {
  return t.project === "" ? t.name === null : !!t.name && z.uuid().safeParse(t.project).success;
}
export function eligible(t: HistoryFile["topics"][number], targets: Destination[]) {
  const exact = targets.find((d) => d.project === t.project);
  if (!linkable(t)) return "Missing project ID or name in this file. Keep the original workspace.";
  if (!exact || t.name !== exact.name) return "Restore the matching project first";
  if (exact.used) return "Already has history";
  return "";
}
export function subset(h: HistoryFile, picks: ReadonlySet<string>): HistoryFile {
  const visuals = h.visuals.filter((v) => picks.has(v.project));
  const ids = new Set(visuals.map((v) => v.id));
  return {
    ...h,
    topics: h.topics.filter((t) => picks.has(t.project)),
    lines: h.lines.filter((l) => picks.has(l.project)),
    visuals,
    images: h.images.filter((i) => ids.has(i.id)),
  };
}
export function counts(h: HistoryFile) {
  const decisions = h.lines.filter((l) => l.kind === "decision").length;
  const calls = new Set(h.lines.flatMap((l) => (l.call ? [l.call] : l.archive ? [l.archive.group] : [])))
    .size;
  return { entries: h.lines.length, decisions, calls, visuals: h.visuals.length, images: h.images.length };
}
export async function protectHistory(input: unknown, password: string) {
  if (password.length < 10 || password.length > 256 || !password.trim())
    throw Error("Choose a password with 10 to 256 characters.");
  const h = historyFile.safeParse(input);
  if (!h.success) throw Error("History couldn’t be verified. No file was made.");
  const payload = new TextEncoder().encode(JSON.stringify(h.data));
  if (payload.length > historyLimit - 2048) throw Error("Choose a smaller project for this backup.");
  return protectBackup(payload, historyHeader, password);
}
export async function readHistoryFile(file: File, password: string): Promise<HistoryFile> {
  if (file.size > historyLimit || file.size < 52) throw Error("Choose an Atlas history file up to 64 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!historyHeader.every((n, i) => bytes[i] === n))
    throw Error("Choose an .atlas-history file. Restore a workspace under Backup and recovery.");
  const body = await openBackup(bytes, historyHeader, password);
  try {
    return historyFile.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body)));
  } catch {
    throw Error("Incomplete or unsupported Atlas history. Check your original backup.");
  }
}
