import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { AudioLines, ArrowRight, LockKeyhole, ShieldCheck } from "lucide-react";
import { Assistant } from "./Assistant";
import { assistantFetch, useConnection, type Session } from "./device-client";
import "./mobile.css";

const b64 = (buffer: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
type Proof =
  | ({ state: "connected" } & Session)
  | { state: "pending"; code: string; until: number }
  | { state: "unlinked" };
// Key handles stay in this browser profile. Bearer sessions are memory only.
async function keyStore(save?: CryptoKeyPair | null): Promise<CryptoKeyPair | undefined> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("atlas-companion", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("identity");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(Error("Private device storage is unavailable."));
  });
  try {
    return await new Promise<CryptoKeyPair | undefined>((resolve, reject) => {
      const tx = db.transaction("identity", save === undefined ? "readonly" : "readwrite");
      const store = tx.objectStore("identity");
      if (save === null) store.delete("browser");
      else if (save) store.add(save, "browser");
      const req = store.get("browser");
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(Error("Cannot save this browser. Check private storage permissions."));
    });
  } finally {
    db.close();
  }
}
async function post<T>(path: string, data: unknown): Promise<T> {
  const res = await fetch("/device/" + path, {
    method: "POST",
    mode: "same-origin",
    redirect: "error",
    cache: "no-store",
    credentials: "omit",
    signal: AbortSignal.timeout(12000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw Error("Couldn’t verify this device. Check the private connection and owner account.");
  return res.json();
}
async function connect(pair = false): Promise<Proof> {
  if (!isSecureContext || !crypto.subtle || location.protocol !== "https:")
    throw Error("Open your private HTTPS address to continue.");
  let keys = await keyStore();
  if (!keys && !pair) return { state: "unlinked" };
  if (!keys)
    keys = await keyStore(
      await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]),
    );
  if (!keys || keys.privateKey.extractable) throw Error("Private key storage is unavailable.");
  const key = b64(await crypto.subtle.exportKey("raw", keys.publicKey));
  const { nonce } = await post<{ nonce: string }>("challenge", { key });
  const message = new TextEncoder().encode(
    JSON.stringify(["atlas-browser-v1", location.origin, nonce, pair]),
  );
  const signature = b64(
    await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, keys.privateKey, message),
  );
  return post<Proof>("prove", { nonce, signature, pair });
}
function Phone() {
  const [s, set] = useState<Proof>({ state: "unlinked" }),
    [busy, wait] = useState(true),
    [error, warn] = useState("");
  const generation = useRef(0);
  function reset(message: string) {
    generation.current++;
    useConnection();
    set({ state: "unlinked" });
    wait(false);
    warn(message);
  }
  async function start(pair: boolean, verify = false) {
    const current = ++generation.current;
    wait(true);
    warn("");
    try {
      const result = await connect(pair);
      if (current !== generation.current) return;
      if (result.state === "connected") useConnection(result);
      else if (result.state === "unlinked" && verify) {
        warn("Approve this code on the computer running Atlas, then check again.");
        return;
      }
      set(result);
    } catch (e) {
      if (current === generation.current)
        warn(e instanceof Error ? e.message : "Reconnect to your computer.");
    } finally {
      if (current === generation.current) wait(false);
    }
  }
  useEffect(() => {
    void start(false);
    const lost = () => reset("This connection ended. Reconnect to check access.");
    const restored = (e: PageTransitionEvent) => {
      if (e.persisted) location.reload();
    };
    window.addEventListener("atlas:device-lost", lost);
    window.addEventListener("pageshow", restored);
    return () => {
      window.removeEventListener("atlas:device-lost", lost);
      window.removeEventListener("pageshow", restored);
    };
  }, []);
  useEffect(() => {
    if (s.state === "unlinked") return;
    const check = () =>
      reset(
        s.state === "pending"
          ? "That code expired. Request a new one."
          : "Session expired. Reconnect to continue.",
      );
    const timer = window.setTimeout(check, Math.max(0, s.until - Date.now()));
    return () => clearTimeout(timer);
  }, [s]);
  async function forget() {
    const res = await assistantFetch("/device/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    if (!res.ok) throw Error("Couldn’t confirm removal. Check devices on the host computer.");
    reset("This device is disconnected.");
    await keyStore(null);
  }
  return (
    <main className="mobile-home">
      <div className="mobile-card">
        <div className="mobile-brand">
          <AudioLines aria-hidden="true" /> Atlas
        </div>
        {s.state === "connected" ? (
          <>
            <h1>Welcome back</h1>
            <p>Connected as {s.access.name}. Open the assistant to continue.</p>
            <Assistant
              key={s.access.id}
              workspace={s.workspace}
              detail=""
              home={false}
              remote={s.access}
              forgetDevice={forget}
            />
          </>
        ) : s.state === "pending" ? (
          <>
            <h1>Confirm this browser</h1>
            <p>On your computer, open Atlas → Voice and privacy → Your devices. Enter this code there.</p>
            <output aria-label="Pairing code">
              {s.code.slice(0, 4)} {s.code.slice(4)}
            </output>
            <p>
              Expires at {new Date(s.until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.
              Keep this code private.
            </p>
            <button disabled={busy} onClick={() => void start(false, true)}>
              Check approval <ArrowRight />
            </button>
            <button className="mobile-alt" onClick={() => reset("")}>
              Back
            </button>
          </>
        ) : (
          <>
            <h1>{busy ? "Connecting…" : "Your private assistant"}</h1>
            <p>Pair this browser with Atlas on your computer. Only approve devices you control.</p>
            <button disabled={busy} onClick={() => void start(true)}>
              Connect this device <ArrowRight />
            </button>
            <div className="mobile-note">
              <LockKeyhole size={17} /> Private key stored in this browser
            </div>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="mobile-note">
          <ShieldCheck size={17} /> Owner access only
        </div>
      </div>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<Phone />);
