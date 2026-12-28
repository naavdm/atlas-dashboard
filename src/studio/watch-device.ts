// Device-only stores don't use server caches. Only a change signal travels
// between open tabs. Recheck on return if a browser disallows that signal.
export function watchDevice(topic: string, check: () => void) {
  let channel: BroadcastChannel | undefined;
  try {
    channel = new BroadcastChannel(topic);
    channel.onmessage = check;
  } catch {
    // Returning to the tab and exporting still trigger a fresh read.
  }
  const visible = () => {
    if (!document.hidden) check();
  };
  window.addEventListener("focus", visible);
  window.addEventListener("pageshow", visible);
  document.addEventListener("visibilitychange", visible);
  return {
    notify() {
      try {
        channel?.postMessage(null);
      } catch {
        // A notification failure must never turn a committed save into an error.
      }
    },
    close() {
      channel?.close();
      window.removeEventListener("focus", visible);
      window.removeEventListener("pageshow", visible);
      document.removeEventListener("visibilitychange", visible);
    },
  };
}

export function signalDevice(topic: string) {
  try {
    const channel = new BroadcastChannel(topic);
    channel.postMessage(null);
    channel.close();
  } catch {
    // Visibility checks and re-reading before use handle isolated tabs.
  }
}
