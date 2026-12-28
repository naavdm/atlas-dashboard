import { open } from "node:fs/promises";
import { constants } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { digest, LocalError, writeJson, syncDirectory } from "../files";
import { codexLink, type CodexLink } from "./contracts";
import { fits, matchesProject, type Selection, type BatchInfo, type LinkReview } from "./codex-selection";
import { confirmLocalThreads } from "./codex";
import type { Brief } from "./context";

const schema = z.strictObject({
  version: z.literal(1),
  workspace: z.uuid(),
  links: z.array(codexLink).max(64).refine(fits),
});
type Saved = z.infer<typeof schema>;
const maxBytes = 1024 * 1024;
async function readFile(file: string): Promise<Saved | undefined> {
  try {
    const f = await open(file, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
    try {
      const st = await f.stat();
      if (
        !st.isFile() ||
        st.size > maxBytes ||
        st.nlink !== 1 ||
        !process.getuid ||
        st.uid !== process.getuid() ||
        (st.mode & 0o077) !== 0
      )
        throw Error();
      return schema.parse(JSON.parse(await f.readFile("utf8")));
    } finally {
      await f.close();
    }
  } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code === "ENOENT") return;
    throw new LocalError(
      409,
      "The private link file couldn’t be verified. Check its ownership, format and permissions.",
    );
  }
}
const changed = () =>
  new LocalError(409, "The projects or chat links changed. Choose the file and verify again.");
const full = () =>
  new LocalError(409, "Choose at most 12 chats per project and 64 total, including existing links.");
const unavailable = () =>
  new LocalError(409, "Couldn’t check the local chat index. Check the desktop account and try again.");
// Private file outside the portable workspace. Its entries can only add to
// the read feed. They are never used to resolve desktop queue destinations.
export class CodexRegistry {
  private staged?: { ticket: string; links: Selection[]; revision: number; until: number };
  private stamp = randomUUID();
  private constructor(
    private root: string,
    private file: string,
    readonly workspace: string,
    readonly enabled: boolean,
    private original: Saved | undefined,
    private conflict: boolean,
  ) {}
  static async load(root: string, workspace: string, enabled: boolean) {
    const file = join(root, "assistant-codex-links.json");
    let saved: Saved | undefined;
    try {
      saved = await readFile(file);
    } catch {
      return new CodexRegistry(root, file, workspace, false, undefined, true);
    }
    const mismatch = !!saved?.links.length && saved.workspace !== workspace;
    return new CodexRegistry(
      root,
      file,
      workspace,
      enabled && !mismatch,
      mismatch ? undefined : saved,
      mismatch,
    );
  }
  private get imported() {
    return this.original?.links ?? [];
  }
  info(base: CodexLink[]): BatchInfo {
    if (this.conflict || !fits([...base, ...this.imported])) return { mode: "conflict", count: 0 };
    return {
      mode: this.enabled ? "open" : "closed",
      count: this.imported.length,
      remove: this.enabled && this.imported.length ? this.stamp : undefined,
    };
  }
  all(base: CodexLink[]) {
    return this.info(base).mode === "conflict" ? base : [...base, ...this.imported];
  }
  // Private provider routes are authorized independently. An already configured
  // route can also be present in a closed import file. Deduplicate only exact
  // read records. Never turn a title, folder or imported ID into a write grant.
  readFeed(base: CodexLink[]) {
    const normal = {links:this.all(base), info:this.info(base)};
    if (this.enabled || this.conflict || normal.info.mode !== "conflict") return normal;
    const extra = this.imported.filter(row=>!base.some(manual=>
      manual.thread===row.thread && manual.project===row.project &&
      manual.title===row.title && manual.cwd===row.cwd));
    const links=[...base,...extra];
    return fits(links) ? {links,info:{mode:"closed" as const,count:this.imported.length}} : normal;
  }
  private async check(base: CodexLink[]) {
    if (this.info(base).mode !== "open")
      throw new LocalError(403, "Open chat setup on the host computer first.");
    if (digest((await readFile(this.file)) ?? null) !== digest(this.original ?? null)) throw changed();
  }
  private async match(home: string, links: Selection[], source: () => Promise<Brief>) {
    const current = await source();
    if (!links.every((l) => matchesProject(current.projects, l))) throw changed();
    const matches = await confirmLocalThreads(home, links).catch(() => {
      throw unavailable();
    });
    return links.filter((l) => matches.has(l.thread));
  }
  async review(
    base: CodexLink[],
    home: string,
    source: () => Promise<Brief>,
    revision: number,
    links: Selection[],
  ): Promise<LinkReview> {
    this.staged = undefined;
    await this.check(base);
    if (!fits(links)) throw full();
    const current = this.all(base);
    const fresh = links.filter((l) => !current.some((c) => c.thread === l.thread));
    const matched = fresh.length ? await this.match(home, fresh, source) : [];
    if (!fits([...current, ...matched])) throw full();
    if (matched.length)
      this.staged = { ticket: randomUUID(), links: matched, revision, until: Date.now() + 300000 };
    return {
      matched: matched.map((l) => l.thread),
      already: links.length - fresh.length,
      ticket: this.staged?.ticket,
    };
  }
  async update(
    base: CodexLink[],
    home: string,
    source: () => Promise<Brief>,
    revision: number,
    input: { type: "save" | "remove"; ticket: string },
    current: () => void,
  ) {
    await this.check(base);
    let links: CodexLink[] = [];
    if (input.type === "save") {
      const review = this.staged;
      if (
        !review ||
        review.ticket !== input.ticket ||
        review.revision !== revision ||
        review.until <= Date.now()
      )
        throw changed();
      const matched = await this.match(home, review.links, source);
      if (matched.length !== review.links.length) throw changed();
      links = [...this.imported, ...matched.map(({ name, ...l }) => l)];
      if (!fits([...base, ...links])) throw full();
      const again = await source();
      if (!matched.every((l) => matchesProject(again.projects, l))) throw changed();
    } else if (!this.imported.length || input.ticket !== this.stamp) throw changed();
    await this.check(base);
    current();
    const next = schema.parse({ version: 1, workspace: this.workspace, links });
    await writeJson(this.file, next, maxBytes);
    this.original = next;
    this.stamp = randomUUID();
    this.staged = undefined;
    await syncDirectory(this.root);
  }
}
