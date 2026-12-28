import { useEffect, useState } from "react";

// One set of keys per workspace and device. None of these enter a shared
// layout, an ordinary export, or an account recovery file.
export const setupStorage = {
  draft: (id: string) => "atlas:onboarding:1:" + id,
  records: (id: string) => "atlas:setup-plan:1:" + id,
  tools: (id: string) => "atlas:setup-tools:1:" + id,
  undo: (id: string) => "atlas:setup-undo:" + id,
};
export const setupEvent = "atlas:setup-tools";
export function setupUpdated() {
  window.dispatchEvent(new Event(setupEvent));
}
export function useDeviceChoices<T>(id: string, read: (id: string) => T) {
  const [value, set] = useState(() => read(id));
  useEffect(() => {
    const sync = () => set(read(id));
    sync();
    window.addEventListener("storage", sync);
    window.addEventListener(setupEvent, sync);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener(setupEvent, sync);
    };
  }, [id, read]);
  return value;
}
