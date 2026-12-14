# Build your own widget

The beta includes one editable React widget called **My widget**. The default example shows how much of your workday is left. Try it in the Linux download or use the source to turn it into a different widget.

## Put it on Home

1. Open **Customize Home → Widget library → My widget**.
2. Pick a column, select **Add to Home**, then **Done**.
3. In Customize Home, select **My widget** to resize it or open its settings. Choose time left or percent complete.

## Make your first change

Start with the [source build instructions](../README.md#build-from-source). Open `src/components/home/CustomWidget.tsx` and change the start and finish hours. For a day that runs from ten to six, use

```ts
const start = 10;
const finish = 18;
```

Use whole hours between 0 and 24, with the finish after the start on the same day. Stop Atlas, run `npm run build` and restart with `./atlas`. Reload Home. Your widget keeps its position and size.

## Turn the example into a different widget

For a clock that helps you coordinate with a teammate in Tokyo, replace the contents of `CustomWidget.tsx` with the following component.

```tsx
import { Clock3 } from "lucide-react";
import { useChoices } from "./widget-options";

export function CustomWidget({ now }: { now: number }) {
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

Home passes a timestamp in milliseconds about every 30 seconds. The layout editor handles sizing, placement and visibility. Keep content inside the card and test narrow layouts. Run `npm run build` and `npm test` before sharing your fork.

Layout exports contain positions, sizes and visibility only. To share the implementation, share your source changes. The example runs inside the dashboard with the same access as any other component. Review code before building, and keep private keys and personal data out of the frontend.
