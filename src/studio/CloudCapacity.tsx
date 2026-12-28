import { driveSources, type Volume } from "@shared/connections";
import { useChoices } from "../components/home/widget-options";
import { Card, Row, Jump } from "./Card";
import { active, statusOf, useSources } from "./connections";
import { dateStamp, go } from "./state";
import { Meter } from "./ui";

// Show provider totals in decimal units. Distinguish exact zero from a small amount.
const units = ["B", "kB", "MB", "GB", "TB", "PB"];
const number = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 });
function size(n: number) {
  let i = 0;
  while (n >= 1000 && i < units.length - 1) {
    n /= 1000;
    i++;
  }
  return number.format(n) + " " + units[i];
}
function percent(v: Volume) {
  if (v.limit === null || v.limit === 0) return null;
  return (v.used * 100) / v.limit;
}
function status(v: Volume) {
  if (v.limit !== null && v.used > v.limit) return size(v.used - v.limit) + " over";
  if (v.remaining !== null) return size(v.remaining) + " free";
  return size(v.used) + " used";
}
function low(v: Volume) {
  return v.remaining === 0 || (percent(v) ?? 0) >= 90;
}
export function CapacityDetails({ volumes }: { volumes: Volume[] }) {
  return (
    <div className="st-stack">
      {volumes.map((v) => {
        const pct = percent(v);
        return (
          <div key={v.scope}>
            <div className="ac-row">
              <strong>{v.scope}</strong>
              <span className={low(v) ? "st-warn" : undefined}>{status(v)}</span>
            </div>
            {pct !== null && <Meter value={pct} label={v.scope + " use"} />}
            <small>
              {v.limit !== null
                ? size(v.used) + " of " + size(v.limit) + " used"
                : v.remaining !== null
                  ? size(v.used) + " used"
                  : "No separate limit reported"}
              {v.trash !== null ? " · " + size(v.trash) + " in trash" : ""}
            </small>
          </div>
        );
      })}
    </div>
  );
}

export function CloudStorage() {
  const q = useSources();
  const compact = useChoices("cloudStorage")[0] === "compact";
  const sources = active(q.data).filter((s) => driveSources.includes(s.config.source));
  return (
    <Card id="cloudStorage" page="integrations" queries={[q]}>
      {!sources.length ? (
        <Jump page="integrations">Connect a storage account</Jump>
      ) : (
        sources.map((s) => {
          const stale = !!s.error || s.auth === "needed";
          const volumes = s.data?.capacity;
          if (!volumes?.length)
            return (
              <Row key={s.config.id} title={s.config.label} alert={stale} click={() => go("integrations")}>
                {statusOf(s)}
              </Row>
            );
          // Drive usage is nested in Google's total, and Dropbox team usage
          // includes its members. Show the shared limit once, never add them.
          const main = volumes.find((v) => v.scope === "Whole team") ?? volumes[0];
          const pct = percent(main);
          const time = s.updated ? dateStamp(s.updated) : "";
          return (
            <div key={s.config.id}>
              <Row
                title={s.config.label}
                meta={stale ? "Last known · " + time : main.scope}
                alert={stale || low(main)}
                click={() => go("integrations")}
              >
                {status(main)}
              </Row>
              {!compact && (
                <>
                  {pct !== null && <Meter value={pct} label={s.config.label + " use"} />}
                  <small>
                    {stale ? statusOf(s) : time}
                    {main.limit !== null
                      ? " · " + size(main.used) + " / " + size(main.limit)
                      : " · Limit unavailable"}
                  </small>
                </>
              )}
            </div>
          );
        })
      )}
    </Card>
  );
}
