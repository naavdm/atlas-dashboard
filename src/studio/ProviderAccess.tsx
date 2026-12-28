import { useId, useState } from "react";
import { ChevronRight, CircleCheckBig, FileUp, KeyRound, Link2, LogIn, type LucideIcon } from "lucide-react";
import { googlePermission, googleSource, type GoogleSource } from "@shared/google";
import { msPermission, type MicrosoftSource } from "@shared/microsoft";
import { providers } from "@shared/connections";
import { isCalendarSource, type CalendarSource } from "@shared/calendar-choice";
import type { Calendar } from "@shared/calendar";
import { AddCalendarSource } from "../components/home/HomeCalendar";
import { Modal } from "./ui";
import "./provider-access.css";

type DirectSource = GoogleSource | MicrosoftSource;
type Auth = "token" | "signin";
type Local = "file" | "subscription";

function Choice({
  icon: Icon,
  label,
  detail,
  select,
  hint,
}: {
  icon: LucideIcon;
  label: string;
  detail: string;
  select: () => void;
  hint?: string;
}) {
  const id = useId();
  return (
    <button
      className="st-access-choice"
      type="button"
      onClick={select}
      aria-labelledby={id}
      aria-describedby={id + "-desc"}
    >
      <Icon aria-hidden size={19} />
      <span>
        <strong id={id}>{label}</strong>
        <span id={id + "-desc"}>
          <small>{detail}</small>
          {hint && <small className="st-access-note">{hint}</small>}
        </span>
      </span>
      <ChevronRight size={16} aria-hidden />
    </button>
  );
}

function CalendarIntake({
  method,
  source,
  back,
  done,
}: {
  method: Local;
  source: CalendarSource;
  back: () => void;
  done: () => void;
}) {
  const [stored, saved] = useState<Calendar["provider"]>();
  if (stored)
    return (
      <Modal title="Calendar added" close={done}>
        <div className="st-stack">
          <div className="st-tools st-good">
            <CircleCheckBig size={18} aria-hidden />
            <strong>{stored === "file" ? "File imported" : "Subscription checked"}</strong>
          </div>
          <p>
            {stored === "file"
              ? "Atlas saved a copy of your calendar. Import a new copy in Calendar settings when events change."
              : "Atlas read the calendar link. Change the link or refresh the calendar in Calendar settings."}
          </p>
          <small>No account was linked. Adding the same calendar again can duplicate events.</small>
          <div className="st-tools">
            <button type="button" className="st-btn primary" data-focus onClick={done}>
              Done
            </button>
          </div>
        </div>
      </Modal>
    );
  return (
    <AddCalendarSource
      initial={method === "file" ? "file" : source === "googleCalendar" ? "google" : "outlook"}
      cancel={back}
      saved={saved}
    />
  );
}

/** Explain prerequisites before presenting a registration or asking for secrets. */
export function ProviderAccess({
  source,
  select,
  close,
  imported,
  preview = false,
  secure,
}: {
  source: DirectSource;
  select?: (method: Auth) => void;
  close: () => void;
  imported?: () => void;
  preview?: boolean;
  secure: boolean;
}) {
  const [local, open] = useState<Local>();
  const google = googleSource(source);
  const calendar = isCalendarSource(source);
  const permission = google ? googlePermission(source) : msPermission(source);
  const provider = google ? "Google" : "Microsoft";
  if (local && calendar)
    return (
      <CalendarIntake
        source={source}
        method={local}
        back={() => open(undefined)}
        done={() => {
          imported?.();
          close();
        }}
      />
    );
  return (
    <Modal title={"Connect " + providers[source]} close={close}>
      <div className="st-stack st-access">
        {preview ? (
          <p>Private accounts and links are disabled in this preview. You can try importing a test file.</p>
        ) : (
          <p>
            {calendar
              ? "How should Atlas read your calendar?"
              : "Choose read access for " + providers[source] + "."}
          </p>
        )}
        <div className="st-access-list">
          {calendar && (
            <Choice
              icon={FileUp}
              label="Import an .ics file"
              detail={
                preview
                  ? "Use a test calendar only."
                  : "No account setup. Import a new copy when events change."
              }
              select={() => open("file")}
            />
          )}
          {calendar && !preview && (
            <Choice
              icon={Link2}
              label="Subscribe with a link"
              detail="Use an existing iCal link for read-only updates."
              hint="Stored locally without encryption. Anyone with the link may see events."
              select={() => open("subscription")}
            />
          )}
          {!preview && select && (
            <>
              <Choice
                icon={LogIn}
                label={provider + " sign-in"}
                detail={
                  google
                    ? "Use a Google Cloud Desktop app file and sign in on this computer."
                    : "Use a Microsoft public client ID with device sign-in enabled."
                }
                hint={
                  secure
                    ? "Can renew access. Saving it with OS encryption is optional."
                    : "Can renew access until the local Atlas server stops."
                }
                select={() => select("signin")}
              />
              <Choice
                icon={KeyRound}
                label="Use an access token"
                detail={"Advanced · Supply " + permission + " access and replace the token when it expires."}
                select={() => select("token")}
              />
            </>
          )}
        </div>
        {source === "oneDrive" && <small>Both options require an existing Microsoft Graph drive ID.</small>}
      </div>
    </Modal>
  );
}
