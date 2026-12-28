import { upgradeLayout } from "@shared/atlas-home-preferences";
import { randomUUID } from "node:crypto";
import { open, readFile, rename, unlink, mkdir, stat } from "node:fs/promises";
import { dirname } from "node:path";

import { isHomeRevision, type SharedHome, type HomeRevision } from "@shared/atlas-home-preferences";

type Change = { actor: "owner"; action: "home.layouts.updated"; at: string; revision: number };
type Saved = HomeRevision & { version: 1; companyId: string; audit: Change[] };
const publicState = ({ preferences, revision }: HomeRevision) => ({ preferences, revision });

export function parseSavedLayouts(text: string, companyId: string): Saved {
  const data: Saved = JSON.parse(text, upgradeLayout);
  if (
    data.version !== 1 ||
    data.companyId !== companyId ||
    !isHomeRevision(publicState(data)) ||
    !Array.isArray(data.audit) ||
    !data.audit.every(
      (item) =>
        item.actor === "owner" &&
        item.action === "home.layouts.updated" &&
        Number.isSafeInteger(item.revision) &&
        typeof item.at === "string",
    )
  )
    throw new Error("Invalid layout store");
  return data;
}

// The standalone workspace already holds an exclusive state lock. Serialize writes within it.
export class HomeLayouts {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(
    private readonly file: string,
    private readonly companyId: string,
  ) {}
  private async read(): Promise<Saved> {
    try {
      if ((await stat(this.file)).size > 500000) throw new Error("Invalid layout store");
      return parseSavedLayouts(await readFile(this.file, "utf8"), this.companyId);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT")
        return { version: 1, companyId: this.companyId, revision: 0, preferences: null, audit: [] };
      throw err;
    }
  }
  async log() {
    return (await this.read()).audit.map((e) => ({
      area: "home",
      action: "Saved Home layout",
      at: Date.parse(e.at),
    }));
  }
  async get() {
    return publicState(await this.read());
  }
  update(expected: number, preferences: SharedHome) {
    const commit = async () => {
      const current = await this.read();
      if (expected !== current.revision) return { status: 409, data: publicState(current) };
      const revision = current.revision + 1;
      const change: Change = {
        actor: "owner",
        action: "home.layouts.updated",
        at: new Date().toISOString(),
        revision,
      };
      const next: Saved = {
        ...current,
        revision,
        preferences,
        audit: [...current.audit.slice(-499), change],
      };
      await mkdir(dirname(this.file), { recursive: true, mode: 0o700 });
      const tmp = this.file + "." + randomUUID() + ".tmp";
      const file = await open(tmp, "wx", 0o600);
      try {
        try {
          await file.writeFile(JSON.stringify(next));
          await file.sync();
        } finally {
          await file.close();
        }
        await rename(tmp, this.file);
      } finally {
        await unlink(tmp).catch(() => {});
      }
      return { status: 200, data: publicState(next) };
    };
    const result = this.queue.then(commit, commit);
    this.queue = result;
    return result;
  }
}
