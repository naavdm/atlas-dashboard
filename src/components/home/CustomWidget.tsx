import { Sun } from "lucide-react";
import { useChoices } from "./widget-options";

// This is the editable widget slot. Keep its "custom" ID stable across builds.
// Home supplies the local clock, so this example needs no polling or credentials.
export function CustomWidget({ now }: { now: number }) {
  const [mode] = useChoices("custom");
  const start = 9;
  const finish = 17;
  const date = new Date(now);
  const minutes = date.getHours() * 60 + date.getMinutes();
  const duration = (finish - start) * 60;
  const elapsed = Math.min(duration, Math.max(0, minutes - start * 60));
  const remaining = duration - elapsed;
  const percent = Math.round(elapsed / duration * 100);
  return <section className="home-panel workday" aria-label="Workday">
    <h2><Sun size={17} aria-hidden/> Workday</h2>
    <div>
      <strong>{mode === "percent" ? percent + "%" :
        Math.floor(remaining / 60) + "h " + remaining % 60 + "m"}</strong>
      <span>{mode === "percent" ? " complete" : " left"}</span>
      <progress value={elapsed} max={duration} aria-label="Workday progress"/>
      <small>{start}:00 – {finish}:00 · Local time</small>
    </div>
  </section>;
}
