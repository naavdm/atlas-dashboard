import { useState } from "react";
import { CalendarClock } from "lucide-react";
import { calendarClock, systemZone } from "../lib/zoned";
import { useStudio, type Preferences } from "./state";
import { Modal, ErrorLine } from "./ui";

function RegionForm({ close }: { close: () => void }) {
  const { prefs, configure, now } = useStudio();
  const [zone, select] = useState(prefs.timeZone);
  const [dateStyle, choose] = useState(prefs.dateStyle);
  const [error, warn] = useState("");
  const options = Array.from(
    new Set(["UTC", ...Intl.supportedValuesOf("timeZone"), ...(zone ? [zone] : [])]),
  ).sort();
  const preview = new Intl.DateTimeFormat(undefined, {
    timeZone: zone || systemZone(),
    weekday: "short",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(now);
  return (
    <Modal title="Workday time zone" close={close}>
      <form
        className="st-stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (configure({ timeZone: zone, dateStyle })) location.reload();
          else warn("Couldn’t save your preference. Allow local storage and try again.");
        }}
      >
        <label>
          Time zone
          <select value={zone} onChange={(e) => select(e.target.value)}>
            <option value="">Device · {systemZone()}</option>
            {options.map((z) => (
              <option key={z} value={z}>
                {z.replaceAll("_", " ")}
              </option>
            ))}
          </select>
        </label>
        <small aria-live="polite">{preview}</small>
        <label>
          Short date labels
          <select value={dateStyle} onChange={(e) => choose(e.target.value as Preferences["dateStyle"])}>
            <option value="regional">Regional</option>
            <option value="iso">Numeric · MM-DD or YYYY-MM-DD</option>
          </select>
        </label>
        <p>
          Changes apply to this workspace on this device. Local events, task due times, habit days and
          deadlines keep their calendar values. Timed calendar feeds and activity use your chosen time zone.
        </p>
        <small>Apply to reload this tab. Reload other open tabs after saving any drafts.</small>
        <ErrorLine error={error} />
        <button className="st-btn primary" type="submit">
          Apply and reload
        </button>
      </form>
    </Modal>
  );
}
export function Region() {
  const { prefs, timeZone } = useStudio();
  const [open, show] = useState(false);
  const changed =
    (prefs.timeZone || systemZone()) !== timeZone || (prefs.dateStyle === "iso") !== calendarClock.iso;
  return (
    <>
      <button className="st-btn" onClick={() => show(true)}>
        <CalendarClock size={15} />
        Workday time zone
      </button>
      <small>Current time zone · {timeZone}</small>
      {changed && (
        <small role="status">
          Saved clock settings changed.{" "}
          <button className="st-link" onClick={() => location.reload()}>
            Reload to apply
          </button>
        </small>
      )}
      {open && <RegionForm close={() => show(false)} />}
    </>
  );
}
