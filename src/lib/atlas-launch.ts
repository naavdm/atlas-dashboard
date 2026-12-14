import { useEffect } from "react";

export function useAtlasLaunchReady(ready: boolean) {
  useEffect(() => {
    if (!ready) return;
    const frame = requestAnimationFrame(() => document.dispatchEvent(new Event("atlas:launch-ready")));
    return () => cancelAnimationFrame(frame);
  }, [ready]);
}
