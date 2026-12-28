import { randomUUID } from "node:crypto";
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { LocalError, readJson, syncDirectory, writeJson } from "./files";
import { stageRecovery } from "./recovery-stage";
import { identitySchema, type Identity } from "./shared/recovery";
import { starterHome } from "./shared/atlas-setup";
import { workspaceList, type WorkspaceCommand } from "./shared/workspaces";
import { HomeLayouts } from "./layouts";

const schema = z
  .object({
    version: z.literal(1),
    entries: z.array(z.object({ identity: identitySchema, archived: z.boolean() }).strict()).max(64),
  })
  .strict()
  .refine((c) => new Set(c.entries.map((r) => r.identity.id)).size === c.entries.length);
type Catalog = z.infer<typeof schema>;

// The original workspace.json remains authoritative. Always save both sides
// to the catalog before switching that pointer. No directory enumeration or
// destructive cleanup is needed even if the second write is interrupted.
export class Workspaces {
  private readonly file: string;
  constructor(private readonly root: string) {
    this.file = join(root, "workspaces.json");
  }
  private read() {
    return readJson<Catalog>(this.file, schema, 100000, () => ({ version: 1, entries: [] }));
  }
  private save(entries: Catalog["entries"]) {
    return writeJson(this.file, schema.parse({ version: 1, entries }), 100000);
  }
  private async peers(current: Identity) {
    return (await this.read()).entries.filter((e) => e.identity.id !== current.id);
  }
  async list(current: Identity) {
    return workspaceList.parse(
      (await this.peers(current)).map(({ identity: { id, name, createdAt }, archived }) => ({
        id,
        name,
        createdAt,
        archived,
      })),
    );
  }
  async unique(current: Identity, name: string) {
    if ((await this.peers(current)).some((r) => r.identity.name.toLowerCase() === name.toLowerCase()))
      throw new LocalError(409, "Choose a different workspace name.");
  }
  // A point predating a rename can carry a name now owned by a different
  // workspace. Prefer the current name in that case, even for archived
  // peers. Startup recovery may have no valid index to fall back to.
  async restoredIdentity(saved: Identity, current?: Identity) {
    const peers = current ? await this.peers(current) : (await this.read()).entries;
    const names = new Set(peers.map(({ identity }) => identity.name.toLowerCase()));
    if (!names.has(saved.name.toLowerCase())) return saved;
    if (current && !names.has(current.name.toLowerCase())) return { ...saved, name: current.name };
    let label = "Recovered workspace",
      n = 1;
    while (names.has(label.toLowerCase())) label = "Recovered workspace " + ++n;
    return { ...saved, name: label };
  }
  async beforeRestore(current: Identity) {
    const { entries } = await this.read();
    const peers = entries.filter((row) => row.identity.id !== current.id);
    if (peers.length !== entries.length) await this.save(peers);
  }
  // Under the exclusive workspace lock, validate capacity and naming before
  // creating an on-disk copy. Publish the new entry only after validating it.
  async addition(current: Identity, name: string) {
    const entries = [{ identity: current, archived: false }, ...(await this.peers(current))];
    if (entries.length >= 64) throw new LocalError(409, "This installation already has 64 workspaces.");
    if (entries.some((r) => r.identity.name.toLowerCase() === name.toLowerCase()))
      throw new LocalError(409, "Choose a different workspace name.");
    return (identity: Identity) => this.save([...entries, { identity, archived: false }]);
  }
  async prepare(current: Identity, c: WorkspaceCommand) {
    if (c.action === "create") {
      const publish = await this.addition(current, c.name);
      const next: Identity = {
        id: randomUUID(),
        name: c.name,
        issuePrefix: "LOCAL",
        createdAt: new Date().toISOString(),
        actor: "owner",
        action: "workspace.created",
      };
      const dir = join(this.root, next.id);
      return stageRecovery(async (stage) => {
        await stage.create(dir);
        await new HomeLayouts(join(dir, "layouts.json"), next.id).update(0, starterHome(c.starter));
        await syncDirectory(dir);
        await syncDirectory(this.root);
        await publish(next);
        stage.published();
        await syncDirectory(this.root);
        return next;
      });
    }
    const peers = await this.peers(current);
    const entries = [{ identity: current, archived: false }, ...peers];
    const selected = peers.find((r) => r.identity.id === c.id);
    if (!selected) throw new LocalError(404, "That workspace isn’t available.");
    if (c.action === "archive") {
      selected.archived = c.archived;
      await this.save(entries);
      return null;
    }
    if (selected.archived) throw new LocalError(409, "Unarchive the workspace before opening it.");
    const dir = await lstat(join(this.root, selected.identity.id)).catch(() => null);
    if (!dir?.isDirectory()) throw new LocalError(409, "The workspace folder is missing or invalid.");
    await this.save(entries);
    return selected.identity;
  }
}
