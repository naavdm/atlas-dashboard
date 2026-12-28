import { useState } from "react";
import { Check, Folder, GitBranch, Pencil, X } from "lucide-react";
import { canonicalRepository, projectAncestors } from "@shared/project-path";
import { remoteName } from "@shared/project-repositories";
import { existingLink, setupProjectLink, type SetupProjectLink } from "@shared/setup-project";
import { gitlabPin, pinGitlab, verifiedGitlab } from "@shared/gitlab";
import { validFolderLabel } from "@shared/project-folder";
import { credentialText } from "@shared/credential-text";
import {
  projectRepositories,
  repositorySchema,
  defaultProjectColor,
  type Project,
  type Directory,
} from "@shared/projects";
import { blankProject, trackingSchema } from "@shared/tracking";
import { active, statusOf, useSources } from "./connections";
import { go, useStudio, useTasks } from "./state";
import { SaveForm, FormActions, Load, Modal, Segments } from "./ui";
import { ProjectFolderPicker, projectFolderAccess } from "./ProjectFolderPicker";
import { ProjectLinkReview, sharedProjectLinks, type SharedLinks } from "./ProjectLinkReview";

export { remoteName };

function addRepository(p: Project, raw: string): Partial<Project> {
  const remote = canonicalRepository(raw);
  if (!remote || credentialText(raw) || credentialText(remote))
    throw Error("Use a GitHub, GitLab or Bitbucket Cloud URL without credentials or a query string.");
  if (projectRepositories(p).includes(remote)) throw Error("This repository is already linked.");
  const name = remote.replace(/^github\.com\//, "");
  if (!p.repository && remote.startsWith("github.com/") && repositorySchema.safeParse(name).success)
    return { repository: name };
  if ((p.repositories?.length ?? 0) >= 16)
    throw Error("A project can link up to 16 additional repositories.");
  return { repositories: [...(p.repositories ?? []), remote] };
}

type FolderDraft = { path: string; label: string; selected?: Directory; relabel?: boolean };
const emptyFolder: FolderDraft = { path: "", label: "" };

async function manualKey(raw: string) {
  const path = projectAncestors(raw)[0];
  if (!path) throw Error("Use an absolute directory below a drive or root, without '..' segments.");
  if (!crypto.subtle) throw Error("Use localhost or HTTPS to create a private directory fingerprint.");
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(path));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function addDirectory(p: Project, folder: FolderDraft): Promise<Partial<Project>> {
  if (folder.relabel && folder.selected) {
    const label = folder.label.trim();
    const { key } = folder.selected;
    if (!validFolderLabel(label)) throw Error("Choose a short label without a file path or credentials.");
    return {
      directories: p.directories?.map((d) => d.key === key ? { ...d, label } : d),
    };
  }
  if ((p.directories?.length ?? 0) >= 16) throw Error("A project can link up to 16 directories.");
  const key = folder.selected?.key ?? (await manualKey(folder.path));
  if (p.directories?.some((d) => d.key === key)) throw Error("This directory is already linked.");
  const alias = folder.label.trim() || "Directory " + key.slice(0, 6);
  if (!validFolderLabel(alias)) throw Error("Choose a short label without a file path or credentials.");
  return { directories: [...(p.directories ?? []), { key, label: alias }] };
}

function DirectoryField({
  folder,
  change,
  disabled,
}: {
  folder: FolderDraft;
  change: (folder: FolderDraft) => void;
  disabled: boolean;
}) {
  const { workspace } = useStudio();
  const native = projectFolderAccess(workspace.preview);
  const { path, label, selected } = folder;
  return (
    <>
      {!folder.relabel && <ProjectFolderPicker
        selected={selected}
        preview={workspace.preview}
        disabled={disabled}
        onSelect={(next) => {
          const keep = label.trim() && label !== selected?.label;
          change({ path: "", label: keep ? label : (next?.label ?? ""), selected: next });
        }}
      />}
      {!selected && (
        <label>
          {native ? "Or paste a folder path" : "Local directory"}
          <input
            placeholder="C:\Work\Studio or /work/studio"
            autoComplete="off"
            spellCheck={false}
            disabled={disabled}
            maxLength={4096}
            value={path}
            onChange={(e) => change({ ...folder, path: e.target.value })}
          />
        </label>
      )}
      <label>
        Directory label
        <input
          placeholder="Optional alias"
          autoComplete="off"
          spellCheck={false}
          maxLength={48}
          disabled={disabled}
          value={label}
          onChange={(e) => change({ ...folder, label: e.target.value })}
        />
      </label>
      {folder.relabel ? (
        <small>Only the label changes. The folder fingerprint and its matches stay the same.</small>
      ) : <small>
        {!native && "Atlas keeps a fingerprint and your label. It never opens this directory. "}
        If you enable Match project folders on an AI connection, Atlas can match earlier and future sessions in this folder and its subfolders.
      </small>}
    </>
  );
}

function RemoteField({ remote, change }: { remote: string; change: (value: string) => void }) {
  return (
    <label>
      Repository URL
      <input
        placeholder="https://gitlab.com/team/project"
        autoComplete="off"
        spellCheck={false}
        maxLength={512}
        value={remote}
        onChange={(e) => change(e.target.value)}
      />
    </label>
  );
}

export function ProjectLinks({
  project: p,
  others,
  patch,
  dirty,
}: {
  project: Project;
  others: Project[];
  patch: (change: Partial<Project>) => void;
  dirty: (pending: boolean) => void;
}) {
  const [remote, setRemote] = useState(""),
    [folder, setFolder] = useState(emptyFolder);
  const [error, warn] = useState(""),
    [busy, working] = useState(false);
  const links = p.repositories ?? [],
    dirs = p.directories ?? [];
  const sources = useSources(links.some((r) => r.startsWith("gitlab.com/")));
  const verified = active(sources.data).filter(verifiedGitlab);
  function verification(r: string) {
    const current = verified.filter((s) => remoteName(s) === r);
    const identity = current.length === 1 ? verifiedGitlab(current[0]) : undefined;
    const pin = gitlabPin(p, r);
    return <>
      {pin && <small>{pin === identity ? "Verified" : "Saved link"} · {pin.slice(0, 8)}</small>}
      {identity && identity !== pin && <>
        <small className={pin ? "st-warn" : ""}>
          {pin ? "A different GitLab project now uses this path." : "Confirm the GitLab project to show its work."}
        </small>
        <button type="button" className="st-link" onClick={() => patch(pinGitlab(p, r, identity))}>
          {pin ? "Link replacement" : "Verify link"} · {identity.slice(0, 8)}
        </button>
      </>}
    </>;
  }
  const keys = new Set(dirs.map((d) => d.key));
  const remotes = new Set(projectRepositories(p));
  const shared = others.filter((other) =>
    other.directories?.some((d) => keys.has(d.key)) || projectRepositories(other).some((r) => remotes.has(r))
  );
  function change(r: string, next: FolderDraft) {
    setRemote(r);
    setFolder(next);
    warn("");
    dirty(!!(r.trim() || next.path || next.selected || next.label.trim()));
  }
  async function add(type: "repository" | "directory") {
    working(true);
    try {
      if (type === "repository") {
        patch(addRepository(p, remote));
        change("", folder);
      } else {
        patch(await addDirectory(p, folder));
        change(remote, emptyFolder);
      }
    } catch (e) {
      warn(e instanceof Error ? e.message : "Could not link this project.");
    } finally {
      working(false);
    }
  }
  return (
    <details className="pr-dependencies">
      <summary>More repositories and directories · {links.length + dirs.length}</summary>
      <div className="pr-associations">
        {shared.length > 0 && (
          <small className="st-warn">
            Shared links with {shared.map((other) => other.name).join(", ")}. Conflicting usage needs review in Project rules.
          </small>
        )}
        {p.repository && links.includes(projectRepositories(p)[0]) && (
          <small>The main GitHub repository will be kept once when you save.</small>
        )}
        {links.map((r) => (
          <div className="pr-between" key={r}>
            <span>{r}{verification(r)}</span>
            <button
              type="button"
              aria-label={"Unlink " + r}
              onClick={() => patch({
                repositories: links.filter((v) => v !== r),
                gitlabPins: p.gitlabPins?.filter((v) => v.repository !== r),
              })}
            >
              <X size={15} />
            </button>
          </div>
        ))}
        <RemoteField remote={remote} change={(r) => change(r, folder)} />
        <button type="button" disabled={!remote.trim() || busy} onClick={() => void add("repository")}>
          <GitBranch size={16} /> Link repository
        </button>
        {dirs.map((d) => (
          <div className="pr-between" key={d.key}>
            <span>
              {d.label} · {d.key.slice(0, 8)}
            </span>
            <button
              type="button"
              aria-label={"Rename directory label " + d.label + " " + d.key.slice(0,8)}
              disabled={busy || !!(folder.selected || folder.path || folder.label)}
              onClick={() => change(remote, {path:"", label:d.label, selected:d, relabel:true})}
            >
              <Pencil size={15} />
            </button>
            <button
              type="button"
              aria-label={"Unlink " + d.label}
              disabled={busy || !!folder.relabel}
              onClick={() => patch({ directories: dirs.filter((v) => v.key !== d.key) })}
            >
              <X size={15} />
            </button>
          </div>
        ))}
        <DirectoryField folder={folder} change={(next) => change(remote, next)} disabled={busy} />
        <button
          type="button"
          disabled={(!folder.path && !folder.selected) || busy}
          onClick={() => void add("directory")}
        >
          <Folder size={16} /> {folder.relabel ? "Update label" : "Link directory"}
        </button>
        {!!error && <small role="alert">{error}</small>}
        {(remote || folder.path || folder.selected || folder.label) && (
          <button type="button" disabled={busy} onClick={() => change("", emptyFolder)}>
            Clear pending links
          </button>
        )}
      </div>
    </details>
  );
}

export function ImportRepository({
  cards,
  close,
  directory,
  setup,
}: {
  setup?: {name: string; propose: (projectName: string, link: SetupProjectLink) => void};
  cards: Project[];
  close: () => void;
  directory?: boolean;
}) {
  const { data, save, busy, error, setError } = useTasks();
  const sources = useSources();
  const connected = active(sources.data).filter(remoteName);
  const [picked, setPicked] = useState<string>();
  const { prefs } = useStudio();
  const [revision] = useState(data.revision);
  const [mode, setMode] = useState<"remote" | "directory">(directory ? "directory" : "remote");
  const [sharing, reviewLinks] = useState<SharedLinks>();
  const [remote, setRemote] = useState(""),
    [folder, setFolder] = useState(emptyFolder);
  const [project, select] = useState(""),
    [name, rename] = useState<string | undefined>(setup?.name.trim() || undefined),
    [working, setWorking] = useState(false);
  const canonical = canonicalRepository(remote);
  const known = cards.filter((p) => projectRepositories(p).includes(canonical));
  const existing = cards.find((p) => p.name === project);
  const linked = folder.selected
    ? cards.filter((p) => p.directories?.some((d) => d.key === folder.selected?.key))
    : [];
  const title =
    name ??
    (mode === "remote"
      ? (canonical.split("/").at(-1)?.slice(0, 48) ?? "")
      : folder.label);
  async function persist(value: Project) {
    if (
      await save(
        { action: "saveProject", previous: existing?.name ?? null, project: value },
        revision,
      )
    )
      go("projects", value.name);
  }
  async function submit() {
    if (busy || working) return;
    if (project && !existing) return setError("That project changed. Reopen this dialog.");
    if (!existing && !title.trim()) return setError("Enter a project name.");
    if (!existing && cards.some((p) => p.name.toLowerCase() === title.trim().toLowerCase()))
      return setError(setup ? "That project already exists. Choose a new name, or leave New project blank to pick a saved project at review." : "That name is already in use. Choose the project under Link to, or enter another name.");
    if (
      !existing &&
      mode === "directory" &&
      (/^(?:[/\\]|~[/\\]|[a-z]:[/\\])/i.test(title.trim()) || credentialText(title))
    )
      return setError("Use a project name without a folder path or credentials.");
    setWorking(true);
    try {
      const draft = existing ?? {
        ...blankProject(title.trim(), defaultProjectColor(title.trim())),
        tracking: trackingSchema.parse({
          method: ["github", "agent"].includes(prefs.method) ? "auto" : prefs.method,
        }),
      };
      let change = mode === "remote" ? addRepository(draft, remote) : await addDirectory(draft, folder);
      if (mode === "remote" && picked) change = pinGitlab(draft, canonical, picked);
      const next = { ...draft, ...change };
      if (setup) {
        const link = setupProjectLink.safeParse(mode === "remote"
          ? { kind: "repository", remote: canonical, identity: picked }
          : { kind: "directory", ...next.directories?.[0] });
        if (!link.success) return setError("Choose a supported repository or folder without credentials.");
        const match = existingLink(link.data, cards);
        if (match) return setError("Already linked to " + match.name +
          ". Choose another link, or review shared links later in Projects.");
        setup.propose(title.trim(), link.data);
        return;
      }
      const review = sharedProjectLinks(next, existing, cards);
      if (review) reviewLinks(review);
      else await persist(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not link this project.");
    } finally {
      setWorking(false);
    }
  }
  return (
    <Modal title={setup ? "Link your project" : "Import project"} close={close} busy={busy || working}>
      <SaveForm busy={busy || working}
        className="st-stack"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {setup && <small>Choose one link for this draft. Add more later in Projects. No connection is enabled here.</small>}
        <Segments
          label="Import from"
          values={{ remote: "Repository", directory: "Local directory" }}
          value={mode}
          select={(value) => {
            setError("");
            setMode(value);
          }}
        />
        {mode === "remote" ? (
          <>
            <Load query={sources} />
            {connected.length > 0 && (
              <div>
                <small>Configured repositories</small>
                {connected.map((s) => (
                  <button
                    key={s.config.id}
                    className="st-row"
                    type="button"
                    aria-pressed={remoteName(s) === remote}
                    onClick={() => {
                      setRemote(remoteName(s));
                      setPicked(verifiedGitlab(s));
                    }}
                  >
                    <GitBranch size={16} />
                    <span className="st-source-note grow">
                      {remoteName(s)}
                      <small>{statusOf(s)}</small>
                    </span>
                    {remoteName(s) === remote && <Check size={16} />}
                  </button>
                ))}
              </div>
            )}
            <RemoteField remote={remote} change={(v) => { setRemote(v); setPicked(undefined); }} />
            {picked && <small>Verified GitLab project · {picked.slice(0, 8)}. This link will pause if the project changes.</small>}
            {known.length ? (
              <small className="st-warn">
                Already linked to {known.map((p) => p.name).join(", ")}. Shared matches require review.
              </small>
            ) : (
              <small>
                GitHub, GitLab or Bitbucket Cloud. Atlas uses existing connections to show work. Pasting a URL
                only links the repository.
              </small>
            )}
          </>
        ) : (
          <>
            <DirectoryField
              folder={folder}
              disabled={busy || working}
              change={(next) => {
                setError("");
                setFolder(next);
              }}
            />
            {linked.length > 0 && (
              <small className="st-warn">
                Already linked to {linked.map((p) => p.name).join(", ")}. Shared matches require review.
              </small>
            )}
          </>
        )}
        {!setup && cards.length > 0 && (
          <label>
            Link to
            <select value={project} onChange={(e) => select(e.target.value)}>
              <option value="">New project</option>
              {cards.map((p) => (
                <option value={p.name} key={p.name}>
                  {p.name}
                  {p.archived ? " · archived" : ""}
                </option>
              ))}
            </select>
          </label>
        )}
        {!project && (
          <label>
            Project name
            <input
              required
              maxLength={48}
              autoComplete="off"
              spellCheck={false}
              value={title}
              onChange={(e) => {
                setError("");
                rename(e.target.value);
              }}
            />
          </label>
        )}
        <FormActions
          busy={busy || working}
          error={error}
          save={setup ? "Use in draft" : project ? "Link to project" : "Create project"}
        />
      </SaveForm>
      {sharing && (
        <ProjectLinkReview
          review={sharing}
          close={() => reviewLinks(undefined)}
          confirm={() => {
            reviewLinks(undefined);
            void persist(sharing.project);
          }}
        />
      )}
    </Modal>
  );
}
