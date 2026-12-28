import { useState } from "react";
import { ArrowUpRight, CircleCheck } from "lucide-react";
import { workTopics, type Insight } from "../lib/insight-data";
import { dayLabel, go } from "./state";
import { Modal } from "./ui";
import "./insight.css";

export function InsightEvidence({
  fact,
  first,
  last,
  dismiss,
  close,
}: {
  fact: Insight;
  first: string;
  last: string;
  dismiss?: () => void;
  close: () => void;
}) {
  const [limit, more] = useState(10);
  const name = fact.area === "personal" ? "Personal" : workTopics[fact.area];
  const high = Math.max(0, ...(fact.bars?.map((b) => b.n) ?? []));
  return (
    <Modal title={fact.topic} wide={!!high} close={close}>
      <div className="st-stack ix-evidence">
        <small>
          {fact.current ? "Current workspace" : dayLabel(first, true) + " – " + dayLabel(last, true)}
        </small>
        <strong className="ix-summary">{fact.message}</strong>
        <div className="st-between">
          {dismiss && (
            <button type="button" className="st-link" onClick={dismiss}>
              <CircleCheck size={15} /> Dismiss insight
            </button>
          )}
          <button
            type="button"
            className="st-btn primary"
            onClick={() => {
              close();
              go(fact.area, fact.target);
            }}
          >
            {fact.action || "Open " + name} <ArrowUpRight size={15} />
          </button>
        </div>
        <div className="ix-proof" data-chart={!!high}>
          <section className="st-stack">
            {high > 0 && (
              <div className="ix-bars" role="group" aria-label="Comparison">
                {fact.bars?.map((b, i) => (
                  <div key={i}>
                    <span>{b.label}</span>
                    <strong>{b.value}</strong>
                    <span aria-hidden className="ix-track">
                      <i style={{ width: Math.max(0, (100 * b.n) / high) + "%" }} />
                    </span>
                  </div>
                ))}
              </div>
            )}
            <h3>How Atlas calculated this</h3>
            <p>{fact.how}</p>
            {fact.companion && (
              <div className="st-stack st-inset">
                <strong>{fact.companion.label}</strong>
                <small>{fact.companion.how}</small>
                <button
                  type="button"
                  className="st-link"
                  onClick={() => {
                    close();
                    go(fact.companion!.area, fact.companion!.target);
                  }}
                >
                  {fact.companion.action} <ArrowUpRight size={14} />
                </button>
              </div>
            )}
            {fact.area === "personal" && <small>{fact.detail}</small>}
          </section>
          <section className="st-stack">
            <h3>Source records</h3>
            <ul className="ix-list">
              {fact.rows.slice(0, limit).map((r, i) => (
                <li key={i}>
                  <span>{r.label}</span>
                  <b>{r.value}</b>
                  {r.note && <small>{r.note}</small>}
                </li>
              ))}
            </ul>
            {limit < fact.rows.length && (
              <button type="button" className="st-link" onClick={() => more(limit + 20)}>
                Show more · {fact.rows.length - limit} left
              </button>
            )}
            {fact.note && <small>{fact.note}</small>}
          </section>
        </div>
      </div>
    </Modal>
  );
}
