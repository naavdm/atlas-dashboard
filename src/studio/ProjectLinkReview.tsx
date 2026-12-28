import { projectRepositories, type Directory, type Project } from "@shared/projects";
import { Modal } from "./ui";

export function directoryDescription({ key, label }: Directory) {
  const alias = label === "Directory " + key.slice(0, 6) ? "" : label + " · ";
  return "Directory · " + alias + key.slice(0, 8);
}

// Show only newly shared identities. Editing a title or a display label and
// promoting an additional GitHub link must not re-open an old decision.
export function sharedProjectLinks(project: Project, original: Project | undefined, projects: Project[]) {
  const others = projects.filter((p) => p.name !== original?.name && (!original?.id || p.id !== original.id));
  const result: { label: string; names: string[] }[] = [];
  const previous = original ? projectRepositories(original) : [];
  const label = (p: Project) => p.name + (p.archived ? " (archived)" : "");
  for (const repo of projectRepositories(project)) {
    if (previous.includes(repo)) continue;
    const matches = others.filter((p) => projectRepositories(p).includes(repo));
    if (matches.length) result.push({ label: repo, names: matches.map(label) });
  }
  for (const folder of project.directories ?? []) {
    if (original?.directories?.some((d) => d.key === folder.key)) continue;
    const matches = others.filter((p) => p.directories?.some((d) => d.key === folder.key));
    if (matches.length) result.push({ label: directoryDescription(folder), names: matches.map(label) });
  }
  return result.length ? { project, links: result } : undefined;
}

export type SharedLinks = ReturnType<typeof sharedProjectLinks>;

export function ProjectLinkReview({
  review,
  close,
  confirm,
}: {
  review: NonNullable<SharedLinks>;
  close: () => void;
  confirm: () => void;
}) {
  return (
    <Modal title="Review shared links" close={close}>
      <div className="st-stack">
        <p>
          {review.links.length === 1 ? "Share this link" : "Share these links"} with{" "}
          <strong>{review.project.name}</strong> too?
        </p>
        {review.links.map(({ label, names }) => (
          <div className="st-source-note" key={label}>
            <strong>{label}</strong>
            <small>Already linked to {names.join(", ")}</small>
          </div>
        ))}
        <small>
          If matches conflict, Atlas leaves the session out of project totals until you assign it in
          Project rules. This also applies to past sessions. Saved assignments stay in place.
        </small>
        <div className="st-actions">
          <button type="button" className="st-btn" data-focus onClick={close}>
            Keep editing
          </button>
          <button type="button" className="st-btn primary" onClick={confirm}>
            Share and save
          </button>
        </div>
      </div>
    </Modal>
  );
}
