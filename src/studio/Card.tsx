import type { ReactNode } from "react";
import { ArrowUpRight, CalendarDays, ChevronRight } from "lucide-react";
import { cards, type CardId } from "@shared/cards";
import { useChoices } from "../components/home/widget-options";
import { cardIcons } from "./icons";
import { go } from "./state";
import "./cards.css";

export function Card({
  id,
  caption,
  page,
  detail,
  tools,
  children,
  queries = [],
  hint,
}: {
  id: CardId;
  caption?: string;
  page: string;
  detail?: string;
  tools?: ReactNode;
  children: ReactNode;
  hint?: ReactNode;
  queries?: { isPending: boolean; isError: boolean; refetch: () => unknown }[];
}) {
  const Icon = cardIcons[id];
  const failed = queries.filter((q) => q.isError);
  const title = caption || cards[id].title;
  return (
    <section className={"home-panel ac-card ac-" + id} aria-label={title}>
      <header className="home-panel-heading">
        <h2>
          <button className="ac-open" onClick={() => go(page, detail)} title={"Open " + title}>
            <Icon size={16} />
            {title}
            <ArrowUpRight size={12} />
          </button>
        </h2>
        {tools}
      </header>
      {failed.length ? (
        <button className="ac-empty" onClick={() => failed.forEach((q) => void q.refetch())}>
          Can’t load this card · Retry
        </button>
      ) : queries.some((q) => q.isPending) ? (
        <small role="status">Reading workspace…</small>
      ) : (
        <>
          <div className="ac-content">{children}</div>
          {hint && <small className="ac-hint">{hint}</small>}
        </>
      )}
    </section>
  );
}
export function Jump({ page, detail, children }: { page: string; detail?: string; children: ReactNode }) {
  return (
    <button className="ac-empty" onClick={() => go(page, detail)}>
      {children}
      <ChevronRight size={14} />
    </button>
  );
}
export function Row({
  title,
  children,
  meta,
  alert,
  click,
}: {
  title: string;
  children?: ReactNode;
  meta?: ReactNode;
  alert?: boolean;
  click?: () => void;
}) {
  const content = (
    <>
      <span className="ac-row-text">
        <span>{title}</span>
        {meta && <small>{meta}</small>}
      </span>
      {children && (
        <span className="ac-value" data-alert={alert}>
          {children}
        </span>
      )}
    </>
  );
  return click ? (
    <button className="ac-row" onClick={click} title={title}>
      {content}
    </button>
  ) : (
    <div className="ac-row" title={title}>
      {content}
    </div>
  );
}

export type DialId = "year" | "deadline" | "automationGauge" | "goalGauge";
export function Dial({
  widget,
  value,
  detail,
  percent,
  caption,
}: {
  widget: DialId;
  value: string;
  detail: string;
  percent?: number;
  caption?: string;
}) {
  const original = widget === "year" || widget === "deadline";
  const Icon = original ? CalendarDays : cardIcons[widget];
  const title = original ? (widget === "year" ? "Year progress" : "Deadline") : cards[widget].title;
  const text =
    caption ?? (value === "Choose" ? "Select date" : detail.split(" · ")[0].replace(/^\d+ days? /, ""));
  const compact = useChoices(widget)[0] === "value";
  return (
    <section className="home-panel home-gauge" aria-label={title} title={detail}>
      <h2>
        <Icon size={16} />
        {title}
      </h2>
      <div className="home-gauge-dial">
        <svg viewBox="0 0 120 120" aria-hidden="true">
          <circle cx="60" cy="60" r="51" className="home-gauge-track" />
          {percent !== undefined && (
            <circle
              cx="60"
              cy="60"
              r="51"
              className="home-gauge-progress"
              pathLength="100"
              strokeDasharray={Math.max(0, Math.min(100, percent)) + " 100"}
              transform={
                widget === "year" ? "translate(120 0) scale(-1 1) rotate(-90 60 60)" : "rotate(-90 60 60)"
              }
            />
          )}
        </svg>
        <div className="home-gauge-reading" data-long={value.length > 4}>
          <strong>{value}</strong>
          <span className={compact ? "sr-only" : undefined} aria-label={detail}>
            {text}
          </span>
        </div>
      </div>
    </section>
  );
}
