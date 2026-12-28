import { calendarClock } from "../lib/zoned";
import { useState } from "react";
import { Archive, ArchiveRestore, ArrowRight, Plus } from "lucide-react";
import { workspaceList, type WorkspaceCommand, type CatalogItem } from "@shared/workspaces";
import { workspaceNameLimit, starterIds, type StarterId } from "@shared/atlas-setup";
import { starterLabels } from "../components/home/local-home";
import { workspaceRequest } from "../api/workspace";
import { endpoint, useResource, useAction, useStudio } from "./state";
import { SaveForm, ErrorLine, Fold, Modal, Load } from "./ui";

export function WorkspaceSwitcher() {
  const { workspace } = useStudio();
  const list = useResource("workspaces", workspaceList, true, 0);
  const a = useAction();
  const [dialog, open] = useState<CatalogItem | "create">();
  const [name, edit] = useState("");
  const [starter, select] = useState<StarterId>("overview");
  async function send(command: WorkspaceCommand) {
    await a.run(async () => {
      const result = await workspaceRequest<{ id: string }>(
        endpoint("workspaces", workspace.id),
        "POST",
        command,
      );
      if (command.action === "archive") {
        await list.refetch();
        return;
      }
      if (result.id === workspace.id) throw Error();
      // A full reload drops the previous workspace's in-memory caches.
      location.replace(location.pathname + location.search + "#home");
      location.reload();
    });
  }
  const peers = list.data ?? [];
  const archived = peers.filter((r) => r.archived);
  function show(item: CatalogItem | "create") {
    edit("");
    a.setError("");
    open(item);
  }
  function row(r: CatalogItem) {
    return (
      <div key={r.id} className="st-row">
        <div className="grow">
          <strong>{r.name}</strong>
          <small>
            Created {new Date(r.createdAt).toLocaleDateString(undefined, { timeZone: calendarClock.zone })}
          </small>
        </div>
        {r.archived ? (
          <button
            className="st-btn"
            disabled={a.busy}
            onClick={() => void send({ action: "archive", id: r.id, archived: false })}
          >
            <ArchiveRestore size={15} />
            Unarchive
          </button>
        ) : (
          <>
            <button
              className="st-icon"
              title="Archive"
              aria-label={"Archive " + r.name}
              disabled={a.busy}
              onClick={() => void send({ action: "archive", id: r.id, archived: true })}
            >
              <Archive size={15} />
            </button>
            <button
              className="st-btn"
              disabled={a.busy}
              aria-label={"Open " + r.name}
              onClick={() => show(r)}
            >
              Open <ArrowRight size={14} />
            </button>
          </>
        )}
      </div>
    );
  }
  return (
    <>
      <Load query={list} />
      {!dialog && <ErrorLine error={a.error} />}
      {peers.filter((r) => !r.archived).map(row)}
      {!!archived.length && <Fold title={"Archived · " + archived.length}>{archived.map(row)}</Fold>}
      <div>
        <button className="st-btn" disabled={!list.data || a.busy} onClick={() => show("create")}>
          <Plus size={15} />
          New workspace
        </button>
      </div>
      <small>
        Each workspace has separate records, layouts, recovery points and connections. One owner controls all
        workspaces. Device tools such as the Codex quota reader are shared.
      </small>
      {dialog && (
        <Modal
          title={dialog === "create" ? "New workspace" : "Open " + dialog.name}
          busy={a.busy}
          close={() => {
            open(undefined);
            a.setError("");
          }}
        >
          <SaveForm busy={a.busy}
            className="st-stack"
            onSubmit={(e) => {
              e.preventDefault();
              void send(
                dialog === "create"
                  ? { action: "create", name: name.trim(), starter }
                  : { action: "switch", id: dialog.id },
              );
            }}
          >
            {dialog === "create" && (
              <>
                <label>
                  New workspace name
                  <input
                    data-focus
                    required
                    maxLength={workspaceNameLimit}
                    value={name}
                    onChange={(e) => edit(e.target.value)}
                  />
                </label>
                <label>
                  Starting layout
                  <select value={starter} onChange={(e) => select(e.target.value as StarterId)}>
                    {starterIds.map((key) => (
                      <option key={key} value={key}>
                        {starterLabels[key][0]}
                      </option>
                    ))}
                  </select>
                </label>
                <small>{starterLabels[starter][1]}</small>
              </>
            )}
            <p>
              Switches this installation for all its open tabs. Save your changes first. Other tabs will need
              a reload. Session tokens will need to be reconnected.
            </p>
            <ErrorLine error={a.error} />
            <button className="st-btn primary" disabled={a.busy || (dialog === "create" && !name.trim())}>
              {dialog === "create" ? "Create and open" : "Switch workspace"}
            </button>
          </SaveForm>
        </Modal>
      )}
    </>
  );
}
