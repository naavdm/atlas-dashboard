# Build your own widget

You can design four widgets in the app, change the Workday card without code, or edit the React source.

## Widget builder

1. Open **Widget builder → Create widget**. Name it and choose a source. Tasks completed, time logged, focus minutes, routine check-ins, AI counters and monetary measures use available workspace records. AI measures include automation tokens, cache and reasoning counters, API and tool calls, recorded spend, charges, fees, estimates and the separate API equivalent. Missing measurements stay blank. Set a project filter where offered.
2. Choose a number, progress ring, progress bar, line chart, bar chart, table, heatmap or target status. Choose a period and a summary. For rings, bars showing progress and target status, give a positive target. The mean is per recorded day. Missing days stay unknown.
3. Choose **Save widget → Place on Home**. Save the layout for the current screen profile. Other profiles have their own placement.
4. For a measure like issues triaged, choose **Manual or file data**. Log a value from the card or use **Import CSV or JSON → Merge into draft** before saving. Entries replace values for matching dates. Keep one non-negative value per day, up to 1,000 distinct dates through today.

Example input formats for the file picker

```csv
date,value
2026-01-08,4
2026-01-09,6
```

```json
[{"day":"2026-01-08","value":4},{"day":"2026-01-09","value":6}]
```

The workspace stores definitions and series. Layout files share the placement of each slot. Move the actual data with a password-protected workspace export.

### Live task lists

Choose **Task checklist**. Show all open tasks, My Day, items due today, overdue items or high and urgent priorities. My Day includes tasks you planned for today and tasks due today. Optionally select a project. Home shows the first four matches by due date and priority. Compact mode shows the first. Select a square to complete a local task or the title to edit it. A lock marks a task waiting on another task. The editor preview is read-only.

### Countdown

Choose a calendar date, saved deadline, project target or active goal with a due date. Atlas counts calendar days in your workspace time zone. Tap the card value to open the corresponding date, project or goal. If a target is removed, edit the widget to choose a new one. A past date alone does not determine completion.

### Make a metric card

Choose **Local JSON metric** or **Public JSON metric** in [Integrations](integrations.md#json-metrics) first. Then choose **Connected JSON metric** in the builder. Select the connection, enter a unit if useful and choose a visualization. A single reading can power a number or a progress ring. Use a line, bar, table or heatmap as observations accumulate.

Each date uses its last observed value. Choose **Latest day** for cumulative counts or rolling windows. Summing those would count the same underlying work more than once. Status text identifies the last check or saved observation. A missing measurement stays missing. Disconnecting the source leaves a widget that can be pointed to a new connection.

### Exchange designs

In a saved slot, open **Share a design → Export design**. The resulting atlas-widget.json has the source type, chart, summary, period, color and task filter where relevant. It leaves out titles, units, project names, dates, targets, readings, IDs and connection settings. The source type may still indicate the kinds of data you track. Review it before sharing.

Choose an empty slot and open **Share a design → Import design** to inspect a file up to 8 KB. Assign a title, target or date where needed and save. This creates a fresh widget using data available in this workspace. Layout templates and widget designs are different files.

## Workday and source customization

The separate React slot **My widget** displays a Workday timer. Change the start and end under **Settings → Workday**. Both are local whole hours within one day, with the finish after the start.

## Put it on Home

1. Open **Customize Home → Widget library → My widget**.
2. Pick a column, select **Add to Home**, then **Done**.
3. In Customize Home, select **My widget** to resize it or open its settings. Choose time left or percent complete.

## Keep project filters private

A project rename updates its custom widgets. Removing a project pauses linked checklists, charts and countdowns. The widget keeps its slot, appearance and measurements. Even if you reuse the old project name, the widget stays paused. Choose **Widget builder → Edit widget** and select another project. For a checklist or chart, **Include all projects** is an explicit choice.

## Turn the example into a different widget

Start with the [source build instructions](../README.md#build-from-source). The component is in `src/components/home/CustomWidget.tsx`. Home passes the current time and configured working hours. Preserve its prop types so callers can keep passing those options.

For a clock that helps you coordinate with a teammate in Tokyo, replace the contents of `CustomWidget.tsx` with the following component.

```tsx
import { Clock3 } from "lucide-react";
import { useChoices } from "./widget-options";

export function CustomWidget({ now }: { now: number; start?: number; finish?: number }) {
  const [mode] = useChoices("custom");
  const tokyo = new Date(now).toLocaleTimeString("en-GB", {
    timeZone: "Asia/Tokyo",
    hour: "2-digit",
    minute: "2-digit",
    hour12: mode === "percent",
  });
  return (
    <section className="home-panel workday" aria-label="Tokyo clock">
      <h2><Clock3 size={17} aria-hidden /> Tokyo</h2>
      <div><strong>{tokyo}</strong></div>
    </section>
  );
}
```

Keep the ID `custom` and the saved option keys stable. In `WidgetSettings.tsx`, change the display labels for that ID to `["Tokyo clock", "Choose a format.", "24-hour", "12-hour"]`. The two stored keys are still `time` and `percent`, in that order. Change the example and description in `WidgetLibrary.tsx` and the name in `home-layout.ts` and `HomeTemplates.tsx` to match.

## What Atlas handles

Home passes a local timestamp in milliseconds. Use that clock instead of an independent interval. The layout editor handles sizing, placement and visibility. Keep content inside the card and test narrow layouts. Run `npm run build` and `npm test` before sharing your fork.

Layout exports contain positions, sizes and visibility only. To share the implementation, share your source changes. The example runs inside the dashboard with the same access as any other component. Review code before building, and keep private keys and personal data out of the frontend.
