import { useId, useState } from "react";
import { FolderOpen } from "lucide-react";
import { isFolderChoice, projectPickerPage } from "@shared/project-folder";
import type { Directory } from "@shared/projects";

type Desktop = Window & { atlasProjectFolder?: { choose(): Promise<unknown> } };

export function projectFolderAccess(preview?: boolean) {
  if (
    preview ||
    document.documentElement.hasAttribute("data-atlas-preview") ||
    window !== window.top ||
    !projectPickerPage(location.href)
  )
    return;
  const bridge = (window as Desktop).atlasProjectFolder;
  return typeof bridge?.choose === "function" ? bridge : undefined;
}

export function ProjectFolderPicker({
  selected,
  onSelect,
  disabled,
  preview,
}: {
  selected?: Directory;
  onSelect: (folder: Directory | undefined) => void;
  disabled?: boolean;
  preview?: boolean;
}) {
  const hint = useId();
  const [choosing, working] = useState(false);
  const [error, warn] = useState("");
  const bridge = projectFolderAccess(preview);
  if (!bridge) return null;
  const choose = async () => {
    if (choosing || disabled) return;
    working(true);
    warn("");
    try {
      const result = await bridge.choose();
      if (result === null) return;
      if (result === "invalid")
        return warn("Choose one project folder inside a drive or share, or paste its full path.");
      if (!isFolderChoice(result)) throw Error();
      onSelect({ key: result.key, label: result.label });
    } catch {
      warn("The folder picker is unavailable. Try again or paste the folder path.");
    } finally {
      working(false);
    }
  };
  return (
    <div className="st-stack">
      <div className="st-tools">
        <button
          type="button"
          className="st-btn"
          data-atlas-project-picker
          aria-haspopup="dialog"
          aria-describedby={hint}
          aria-busy={choosing}
          disabled={disabled}
          onClick={choose}
        >
          <FolderOpen size={16} aria-hidden />
          {choosing ? "Choosing…" : selected ? "Change folder" : "Choose folder"}
        </button>
        {selected && (
          <button
            type="button"
            className="st-link"
            disabled={choosing || disabled}
            onClick={() => {
              warn("");
              onSelect(undefined);
            }}
          >
            Clear folder
          </button>
        )}
      </div>
      {selected && (
        <small role="status">
          Selected · {selected.label} · {selected.key.slice(0, 8)}
        </small>
      )}
      <small id={hint}>
        Atlas reads no files. Your label and fingerprint are visible in this workspace. A shared computer may
        remember recent folders.
      </small>
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
