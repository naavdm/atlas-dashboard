import { useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { locate, passages, selectedText } from "./passages";
import type { Frame, Visual } from "./contracts";

export function DocumentPane({ item, part, zoom }: { item: Visual; part: Frame["passage"]; zoom: number }) {
  const panel = useRef<HTMLDivElement>(null);
  const marker = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const box = panel.current,
      mark = marker.current;
    if (!box || !mark) return;
    const center = () => {
      const rect = mark.getBoundingClientRect();
      box.scrollTop +=
        rect.top - box.getBoundingClientRect().top - Math.max(8, (box.clientHeight - rect.height) / 2);
    };
    center();
    const observer = new ResizeObserver(center);
    observer.observe(box);
    observer.observe(box.firstElementChild!);
    return () => observer.disconnect();
  }, [part?.start, part?.end, item.id, zoom]);
  return (
    <div
      className="aa-chart aa-paper"
      tabIndex={0}
      role="region"
      aria-label={item.title}
      ref={panel}
      style={{ fontSize: zoom + "em" }}
    >
      <p dir="auto">
        {part ? (
          <>
            {item.content.slice(0, part.start)}
            <mark ref={marker}>{item.content.slice(part.start, part.end)}</mark>
            {item.content.slice(part.end)}
          </>
        ) : (
          item.content
        )}
      </p>
    </div>
  );
}

const signature = (f: Frame) => JSON.stringify([f.asset, f.compare, f.passage, f.comparePassage]);
export function PassageControls({
  first,
  second,
  frame,
  update,
}: {
  first: Visual;
  second?: Visual;
  frame: Frame;
  update: (patch: Partial<Frame>) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<{ key: string; value: string }>();
  const phrase =
    draft?.key === signature(frame)
      ? draft.value
      : selectedText(first, frame.passage) || selectedText(second, frame.comparePassage);
  const apply = (value: string, patch: Partial<Frame>) => {
    setDraft({ key: signature({ ...frame, ...patch }), value });
    update(patch);
  };
  const search = (value: string) =>
    apply(value, { passage: locate(first, value), comparePassage: locate(second, value) });
  const bins = ([first, second] as const).flatMap((doc, i) => {
    const part = i ? frame.comparePassage : frame.passage;
    if (!doc || doc.kind !== "document" || part === undefined) return [];
    const key = i ? "comparePassage" : "passage";
    const list = passages(doc.content, phrase);
    const pos = list.findIndex((r) => r.start === part?.start && r.end === part?.end);
    const move = (delta: number) => {
      if (list.length)
        apply(phrase, { [key]: list[pos < 0 ? 0 : (pos + delta + list.length) % list.length] });
    };
    return [{ label: second ? (i ? "B" : "A") : "", key, pos, count: list.length, move }];
  });
  return (
    <div className="aa-find">
      <div>
        <Search aria-hidden="true" />
        <input
          ref={input}
          type="text"
          maxLength={120}
          autoComplete="off"
          spellCheck={false}
          aria-label="Find in document"
          placeholder={
            second?.kind === "document" && first.kind === "document"
              ? "Find in both documents"
              : "Find in document"
          }
          value={phrase}
          onChange={(e) => search(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              bins.find((b) => b.count > 1)?.move(e.shiftKey ? -1 : 1);
            }
            if (e.key === "Escape" && (phrase || bins.length)) {
              e.stopPropagation();
              e.preventDefault();
              search("");
            }
          }}
        />
        {(phrase || bins.length > 0) && (
          <button
            aria-label="Clear document search"
            onClick={() => {
              search("");
              input.current?.focus();
            }}
          >
            <X />
          </button>
        )}
      </div>
      {bins.map(({ label, key, pos, count, move }) => (
        <span key={key}>
          <small role="status">
            {label ? label + " · " : ""}
            {pos < 0 ? "No match" : pos + 1 + " of " + count}
          </small>
          {(count > 1 || (pos < 0 && count > 0)) && (
            <>
              <button aria-label={("Previous match " + label).trim()} onClick={() => move(-1)}>
                <ChevronUp />
              </button>
              <button aria-label={("Next match " + label).trim()} onClick={() => move(1)}>
                <ChevronDown />
              </button>
            </>
          )}
        </span>
      ))}
    </div>
  );
}
