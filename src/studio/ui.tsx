import {
  useLayoutEffect,
  useId,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type FocusEvent,
  type ReactNode,
} from "react";
import { Info, ArrowUpRight, Check, ChevronDown, CircleAlert, X, type LucideIcon } from "lucide-react";
import { createPortal } from "react-dom";
import { colors, type Project } from "@shared/projects";
import { safeLink } from "@shared/planner";
import { projectNames, type Todos } from "@shared/todos";
export { projectNames };

export function Title({
  title,
  children,
  tools,
  icon: Icon,
  help = false,
}: {
  help?: boolean;
  title: string;
  children?: ReactNode;
  tools?: ReactNode;
  icon: LucideIcon;
}) {
  const [explaining, explain] = useState(false);
  const description = useId();
  return (
    <header className="st-title">
      <div>
        <div className="st-heading-line">
          <h1 tabIndex={-1}>
            <Icon size={24} aria-hidden />
            {title}
          </h1>
          {help && children && (
            <button
              className="st-heading-help"
              type="button"
              aria-controls={description}
              aria-label={"About " + title}
              title={"About " + title}
              aria-expanded={explaining}
              onClick={() => explain(!explaining)}
              onKeyDown={(e) => {
                if (e.key === "Escape") explain(false);
              }}
            >
              <Info size={16} aria-hidden />
            </button>
          )}
        </div>
        {children && (
          <p id={description} hidden={help && !explaining}>
            {children}
          </p>
        )}
      </div>
      {tools && <div className="st-tools">{tools}</div>}
    </header>
  );
}
export function Panel({
  title,
  children,
  tools,
  className = "",
  icon: Icon,
  anchor,
}: {
  anchor?: string;
  title?: ReactNode;
  children: ReactNode;
  tools?: ReactNode;
  className?: string;
  icon?: LucideIcon;
}) {
  return (
    <section className={"home-panel st-panel " + className}>
      {(title || tools) && (
        <header className="home-panel-heading">
          <h2 id={anchor ? "setting-" + anchor : undefined} tabIndex={anchor ? -1 : undefined}>
            {Icon && <Icon size={16} aria-hidden />}
            {title}
          </h2>
          {tools}
        </header>
      )}
      {children}
    </section>
  );
}
export function Load({ query }: { query: { isError: boolean; isPending: boolean; refetch: () => unknown } }) {
  return query.isError ? (
    <p role="alert" className="st-alert">
      <CircleAlert size={16} /> Couldn’t load the latest data.{" "}
      <button className="st-link" onClick={() => void query.refetch()}>
        Retry
      </button>
    </p>
  ) : query.isPending ? (
    <p role="status" className="st-dim">
      Loading…
    </p>
  ) : null;
}
export function ErrorLine({ error }: { error: string }) {
  return error ? (
    <p role="alert" className="st-alert">
      <CircleAlert size={16} />
      {error}
    </p>
  ) : null;
}
export function Empty({
  icon: Icon,
  title,
  children,
  action,
}: {
  icon: LucideIcon;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="st-empty">
      <Icon size={28} aria-hidden />
      <strong>{title}</strong>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}
export function Stat({
  name,
  value,
  detail,
  icon: Icon,
}: {
  name: string;
  value: ReactNode;
  detail?: ReactNode;
  icon?: LucideIcon;
}) {
  return (
    <article className="home-panel st-stat">
      <span>
        {Icon && <Icon size={16} aria-hidden />}
        {name}
      </span>
      <strong>{value}</strong>
      {detail && <small>{detail}</small>}
    </article>
  );
}
export function Meter({ value, label }: { value: number; label: string }) {
  return (
    <progress className="st-meter" max={100} value={Math.max(0, Math.min(100, value))} aria-label={label} />
  );
}
export function Segments<T extends string>({
  label,
  values,
  value,
  select,
}: {
  label: string;
  values: Record<T, string>;
  value: T;
  select: (v: T) => void;
}) {
  return (
    <div role="group" className="st-segments" aria-label={label}>
      {(Object.keys(values) as T[]).map((k) => (
        <button type="button" key={k} aria-pressed={value === k} onClick={() => select(k)}>
          {values[k]}
        </button>
      ))}
    </div>
  );
}
// Some engines leave partially visible controls clipped in nested lists.
// Respect pointer activation, and ignore focus in a child portal.
export function keepFieldVisible(event: FocusEvent<HTMLElement>) {
  const { currentTarget, target } = event;
  if (!currentTarget.contains(target) || target.tabIndex < 0 || !target.matches(":focus-visible")) return;
  if (currentTarget.scrollHeight > currentTarget.clientHeight)
    target.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
}

export function Modal({
  title,
  children,
  close,
  busy = false,
  wide = false,
  compact = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  busy?: boolean;
  wide?: boolean;
  compact?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // Close while the element is still mounted so the browser restores the trigger.
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    const focus = dialog.querySelector<HTMLElement>("[data-focus]");
    focus?.focus();
    return () => dialog.close();
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      className="studio st-modal"
      data-wide={wide}
      data-compact={compact || undefined}
      // Repeated native close requests can become non-cancelable in Chromium.
      // Let the browser gate them before dispatch, alongside onCancel below.
      closedby={busy ? "none" : "closerequest"}
      aria-labelledby={titleId}
      onCancel={(e) => {
        // React forwards events from portalled settings. Escape only closes
        // the topmost dialog, keeping the parent form and its draft intact.
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <header role="presentation">
        <h2 id={titleId}>{title}</h2>
        <button className="st-icon" type="button" aria-label="Close dialog" disabled={busy} onClick={close}>
          <X size={18} />
        </button>
      </header>
      {children}
    </dialog>,
    document.body,
  );
}
// A slow save can otherwise discard edits made after the snapshot was sent.
// A native fieldset also covers controls inside nested editor components.
// On failure the dialog stays open. Restore focus only if disabling the
// original control left the keyboard with nowhere to go.
export function SaveForm({
  busy,
  children,
  onSubmit,
  ...props
}: ComponentPropsWithoutRef<"form"> & { busy: boolean }) {
  const last = useRef<HTMLElement | null>(null);
  const saving = useRef(false);
  useLayoutEffect(() => {
    const field = last.current;
    const active = document.activeElement;
    if (
      !busy &&
      saving.current &&
      field?.isConnected &&
      !field.matches(":disabled") &&
      (!active || active === document.body || active === field.closest("dialog"))
    ) {
      field.focus({ preventScroll: true });
      if (field.matches(":focus-visible")) field.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    saving.current = busy;
  }, [busy]);
  return (
    <form
      {...props}
      aria-busy={busy}
      onFocusCapture={(e) => {
        if (e.currentTarget.contains(e.target)) last.current = e.target;
        props.onFocusCapture?.(e);
      }}
      onSubmit={(e) => {
        // React events can also bubble into a parent editor through a portal.
        if (busy || e.target !== e.currentTarget) e.preventDefault();
        else onSubmit?.(e);
      }}
    >
      <fieldset className="st-write-scope" disabled={busy}>
        {children}
      </fieldset>
    </form>
  );
}

export function FormActions({
  busy,
  disabled = false,
  error,
  remove,
  save = "Save",
  message = "Delete permanently?",
  removeLabel = "Delete",
}: {
  busy: boolean;
  error: string;
  remove?: () => void;
  disabled?: boolean;
  save?: string;
  message?: string;
  removeLabel?: "Delete" | "Disconnect";
}) {
  const [confirm, set] = useState(false);
  return (
    <>
      <ErrorLine error={error} />
      <footer className="st-actions">
        {remove &&
          (confirm ? (
            <div className="st-tools">
              <span>{message}</span>
              <button type="button" className="st-btn danger" disabled={busy} onClick={remove}>
                Confirm {removeLabel.toLowerCase()}
              </button>
              <button type="button" className="st-btn" onClick={() => set(false)}>
                Keep
              </button>
            </div>
          ) : (
            <button className="st-link danger" type="button" onClick={() => set(true)}>
              {removeLabel}
            </button>
          ))}
        {!confirm && (
          <button type="submit" className="st-btn primary" disabled={busy || disabled}>
            {busy ? "Saving…" : save}
          </button>
        )}
      </footer>
    </>
  );
}
export const palette = {
  ocean: "#1adfff",
  mint: "#29e2b2",
  iris: "#b59cff",
  sunset: "#ffb469",
  rose: "#ff849c",
};
export function ColorPicker({
  value,
  change,
}: {
  value: Project["color"];
  change: (v: Project["color"]) => void;
}) {
  return (
    <fieldset className="st-colors">
      <legend>Color</legend>
      {colors.map((c) => (
        <button
          key={c}
          type="button"
          aria-label={c}
          title={c}
          aria-pressed={value === c}
          style={{ color: palette[c] }}
          onClick={() => change(c)}
        >
          <span>{value === c && <Check size={14} />}</span>
        </button>
      ))}
    </fieldset>
  );
}
export function ProjectField({
  data,
  value,
  change,
  label = "Project",
  free = false,
  required = false,
  all = "No project",
}: {
  data: Todos;
  value: string;
  change: (v: string) => void;
  label?: string;
  free?: boolean;
  all?: string;
  required?: boolean;
}) {
  const uid = useId();
  const names = projectNames(data);
  if (!free && value && !names.includes(value)) names.push(value);
  const options = names.map((n) => (
    <option key={n} value={n}>
      {n}
    </option>
  ));
  return (
    <label>
      {label}
      {free ? (
        <>
          <input
            aria-label={label}
            required={required}
            list={uid}
            value={value}
            onChange={(e) => change(e.target.value)}
            maxLength={48}
            placeholder={required ? "Choose or enter a project" : "Optional"}
          />
          <datalist id={uid}>{options}</datalist>
        </>
      ) : (
        <select aria-label={label} value={value} onChange={(e) => change(e.target.value)}>
          <option value="">{all}</option>
          {options}
        </select>
      )}
    </label>
  );
}
export function OutLink({ url, children }: { url: string; children: ReactNode }) {
  if (!safeLink.safeParse(url).success) return <span>{children}</span>;
  return (
    <a target="_blank" rel="noopener noreferrer" className="st-link" href={url}>
      {children}
      <ArrowUpRight size={14} aria-hidden />
    </a>
  );
}
export function Fold({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="st-fold">
      <summary>
        {title}
        <ChevronDown size={16} />
      </summary>
      <div className="st-stack">{children}</div>
    </details>
  );
}
