import { useState } from "react";
import { Smartphone, ShieldCheck } from "lucide-react";
import type { DeviceList, DeviceAccess } from "./contracts";
import { workspaceRequest } from "./device-client";

export function DevicePanel({ path }: { path: string }) {
  const [list, set] = useState<DeviceList>(),
    [name, label] = useState(""),
    [code, enter] = useState(""),
    [days, limit] = useState(7);
  const [models, providers] = useState(false),
    [work, dispatch] = useState(false);
  const [busy, wait] = useState(false),
    [error, warn] = useState("");
  async function run(body?: object) {
    wait(true);
    warn("");
    try {
      const result = await workspaceRequest<DeviceList>(path + "/devices", body ? "POST" : "GET", body);
      set(result);
      if (body) {
        enter("");
        label("");
        providers(false);
        dispatch(false);
      }
    } catch (e) {
      warn(e instanceof Error ? e.message : "Could not update this device.");
    } finally {
      wait(false);
    }
  }
  return (
    <details
      className="aa-device-settings"
      onToggle={(e) => {
        if (e.currentTarget.open) void run();
        else enter("");
      }}
    >
      <summary>Your devices</summary>
      {list?.origin ? (
        <div className="aa-pair">
          <p>Open this address on your own device with Tailscale connected.</p>
          <code>{list.origin}</code>
          <p>
            Can’t connect? Run <code>./atlas --companion-check</code> on this computer to check the private
            route.
          </p>
          {list.devices.length > 0 && (
            <button type="button" disabled={busy} onClick={() => void run()}>
              Refresh device activity
            </button>
          )}
          {list.devices.map((d) => (
            <article key={d.id}>
              <strong>
                <Smartphone size={16} /> {d.name}
              </strong>
              <p>
                {d.models ? "Models allowed" : "Local chat"} ·{" "}
                {d.work ? "Work approvals allowed" : "Drafts only"} · Until{" "}
                {new Date(d.until).toLocaleString()}
              </p>
              <p>
                {d.verified
                  ? "Last verified " + new Date(d.verified).toLocaleString()
                  : "Waiting for a verified connection"}
              </p>
              <button disabled={busy} onClick={() => void run({ type: "revoke", id: d.id })}>
                Revoke {d.name}
              </button>
            </article>
          ))}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run({ type: "allow", code, name, days, models, work });
            }}
          >
            <h3>Pair a browser</h3>
            <p>
              Only enter a code shown on a device you control. It can access this workspace’s private Atlas
              history, projects, visuals and linked results, save notes and prepare drafts.
            </p>
            <label>
              Device name
              <input
                required
                value={name}
                onChange={(e) => label(e.target.value)}
                maxLength={40}
                placeholder="My phone"
              />
            </label>
            <label>
              Code from this device
              <input
                required
                inputMode="numeric"
                autoComplete="off"
                value={code}
                pattern="[0-9]{8}"
                onChange={(e) => enter(e.target.value.replace(/\s/g, ""))}
                placeholder="8 digits"
              />
            </label>
            <label>
              Allow access for
              <select value={days} onChange={(e) => limit(+e.target.value)}>
                {[1, 7, 30].map((n) => (
                  <option key={n} value={n}>
                    {n} {n === 1 ? "day" : "days"}
                  </option>
                ))}
              </select>
            </label>
            <label className="aa-toggle">
              <input type="checkbox" checked={models} onChange={(e) => providers(e.target.checked)} />
              Allow configured text, image and voice models. Charges may apply.
            </label>
            <label className="aa-toggle">
              <input type="checkbox" checked={work} onChange={(e) => dispatch(e.target.checked)} />
              Allow work approvals and controls. Each draft still needs approval.
            </label>
            <button className="aa-main" disabled={busy || !name.trim() || code.length !== 8}>
              <ShieldCheck />
              Approve device
            </button>
          </form>
        </div>
      ) : list ? (
        <p>
          Device access is off. On Linux, run <code>./atlas --companion-check</code> to find the next step.
          See the Assistant guide for private setup. Never forward the Dashboard port.
        </p>
      ) : null}
      {busy && <p role="status">Checking devices…</p>}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
export function DeviceStatus({ access, forget }: { access: DeviceAccess; forget: () => Promise<void> }) {
  const [warning, warn] = useState("");
  return (
    <section className="aa-options">
      <h2>{access.name}</h2>
      <p>This browser is paired until {new Date(access.until).toLocaleString()}.</p>
      <p>
        {access.models
          ? "Configured models may use paid credits. Enable providers on the computer hosting Atlas."
          : "Local conversation only. Pair with model access to use live voice."}
      </p>
      <p>
        {access.work
          ? "You can approve individual drafts here."
          : "Prepare drafts here and approve work on your computer."}
      </p>
      <details>
        <summary>Disconnect this device</summary>
        <p>You’ll need to pair again. Any queued agent work can still run.</p>
        <button
          onClick={() =>
            void forget().catch(() => warn("Check the connection and revoke this device from your computer."))
          }
        >
          Revoke this browser
        </button>
      </details>
      {warning && <p role="alert">{warning}</p>}
    </section>
  );
}
