import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, BookOpen, Search } from "lucide-react";
import { z } from "zod";
import { Modal, OutLink } from "./ui";
import { version } from "../../package.json";
import "./guide.css";

const shape = z
  .array(
    z.object({
      key: z.string(),
      label: z.string(),
      sections: z.array(z.object({ id: z.string(), title: z.string(), body: z.string() })).min(1),
    }),
  )
  .min(1);
type Chapter = z.infer<typeof shape>[number];
type Section = Chapter["sections"][number];
const eventName = "atlas-guide";
export function openGuide(topic = "start") {
  window.dispatchEvent(new CustomEvent(eventName, { detail: topic }));
}

export function GuideHost({ disabled, keys }: { disabled: boolean; keys: boolean }) {
  const [topic, select] = useState<string>();
  useEffect(() => {
    function show(e: Event) {
      if (!disabled && e instanceof CustomEvent && typeof e.detail === "string") select(e.detail || "start");
    }
    function key(e: KeyboardEvent) {
      if (
        e.key === "F1" &&
        !e.repeat &&
        !e.defaultPrevented &&
        keys &&
        !disabled &&
        !document.querySelector("dialog[open]")
      ) {
        e.preventDefault();
        select("start");
      }
    }
    window.addEventListener(eventName, show);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener(eventName, show);
      window.removeEventListener("keydown", key);
    };
  }, [disabled, keys]);
  return topic && !disabled ? <Guide key={topic} topic={topic} close={() => select(undefined)} /> : null;
}

type Jump = (dest: string) => void;

// The bundled handbook uses a small set of markup. No HTML evaluation and no
// request for a remote image, script or style, even inside a code example.
function inline(text: string, jump: Jump): ReactNode[] {
  const pieces: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(/`([^`]+)`|\*\*(.+?)\*\*|\[([^\]]+)\]\(([^)]+)\)/g)) {
    const i = match.index!;
    pieces.push(text.slice(last, i));
    if (match[1]) pieces.push(<code key={i}>{match[1]}</code>);
    else if (match[2]) pieces.push(<strong key={i}>{match[2]}</strong>);
    else {
      const href = match[4],
        label = match[3];
      if (href.startsWith("guide:"))
        pieces.push(
          <button type="button" className="st-link" key={i} onClick={() => jump(href.slice(6))}>
            {label}
          </button>,
        );
      else if (href.startsWith("https://"))
        pieces.push(
          <OutLink key={i} url={href}>
            {label}
          </OutLink>,
        );
      else pieces.push(label);
    }
    last = i + match[0].length;
  }
  pieces.push(text.slice(last));
  return pieces;
}
function body(text: string, jump: Jump) {
  const nodes: ReactNode[] = [];
  const lines = text.split("\n");
  const cells = (s: string) =>
    s
      .slice(1, -1)
      .split("|")
      .map((x) => x.trim());
  for (let i = 0; i < lines.length; ) {
    const first = i,
      line = lines[i++];
    if (!line.trim()) continue;
    if (line.startsWith("```")) {
      while (i < lines.length && !lines[i].startsWith("```")) i++;
      nodes.push(
        <pre key={first}>
          <code>{lines.slice(first + 1, i++).join("\n")}</code>
        </pre>,
      );
    } else if (line.startsWith("|") && line.endsWith("|") && lines[i]?.startsWith("| ---")) {
      const headers = cells(line);
      i++;
      const rows: ReactNode[] = [];
      while (lines[i]?.startsWith("|")) {
        const [name, ...fields] = cells(lines[i++]);
        rows.push(
          <div key={i}>
            <dt>{inline(name, jump)}</dt>
            <dd>
              {fields.map((v, k) => (
                <p key={k}>
                  {fields.length > 1 && <strong>{headers[k + 1]} · </strong>}
                  {inline(v, jump)}
                </p>
              ))}
            </dd>
          </div>,
        );
      }
      nodes.push(
        <dl className="st-guide-list" key={first} aria-label={headers.join(" and ")}>
          {rows}
        </dl>,
      );
    } else if (/^(?:\d+\.|-)\s/.test(line)) {
      const List = line.startsWith("-") ? "ul" : "ol";
      const pattern = List === "ol" ? /^\d+\.\s/ : /^-\s/;
      while (i < lines.length && pattern.test(lines[i])) i++;
      nodes.push(
        <List key={first}>
          {lines.slice(first, i).map((s, k) => (
            <li key={k}>{inline(s.replace(pattern, ""), jump)}</li>
          ))}
        </List>,
      );
    } else nodes.push(<p key={first}>{inline(line, jump)}</p>);
  }
  return nodes;
}

const findText = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\d]+/gu, " ")
    .trim();
function Reader({ data, topic }: { data: Chapter[]; topic: string }) {
  const [at, select] = useState(topic);
  const [trail, remember] = useState<string[]>([]);
  const [search, filter] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const [key, id] = at.split("#");
  const current = data.find((c) => c.key === key) ?? data[0];
  const all = data.flatMap((c) => c.sections.map((s) => ({ c, s })));
  const section = current.sections.find((s) => s.id === id) ?? current.sections[0];
  const address = (c: Chapter, s: Section) => c.key + "#" + s.id;
  const path = address(current, section);
  const index = all.findIndex((r) => r.s === section);
  const next = all[index + 1],
    previous = all[index - 1];
  function jump(dest: string, back = false) {
    if (back) remember((t) => t.slice(0, -1));
    else if (dest !== path) remember((t) => [...t.slice(-19), path]);
    filter("");
    select(dest);
    requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true });
      heading.current?.closest("dialog")?.scrollTo(0, 0);
    });
  }
  const query = findText(search);
  const words = query.split(" ").filter(Boolean);
  const hits = words.length
    ? all
        .flatMap(({ c, s }) => {
          const heading = findText(s.title),
            chapter = findText(c.label);
          const full = heading + " " + chapter + " " + findText(s.body);
          if (!words.every((w) => full.includes(w))) return [];
          const rank =
            heading === query
              ? 5
              : heading.includes(query)
                ? 4
                : chapter === query
                  ? 3
                  : words.every((w) => heading.includes(w))
                    ? 2
                    : full.includes(query)
                      ? 1
                      : 0;
          return [{ c, s, rank }];
        })
        .sort((a, b) => b.rank - a.rank)
    : [];
  return (
    <div className="st-guide">
      <div className="st-search">
        <Search size={16} aria-hidden />
        <input
          data-focus
          type="search"
          aria-label="Search guides"
          placeholder="Search all guides"
          value={search}
          maxLength={100}
          onChange={(e) => filter(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing && hits.length) {
              e.preventDefault();
              jump(address(hits[0].c, hits[0].s));
            } else if (e.key === "Escape" && search) {
              e.preventDefault();
              e.stopPropagation();
              filter("");
            }
          }}
        />
      </div>
      {words.length ? (
        <div className="st-stack">
          <small role="status">
            {hits.length
              ? hits.length + " matching " + (hits.length === 1 ? "section" : "sections")
              : "No sections match. Try a short term like quota or calendar."}
          </small>
          {hits.map(({ c, s }) => (
            <button className="st-guide-hit" key={address(c, s)} onClick={() => jump(address(c, s))}>
              <span>{c.label}</span>
              <strong>{s.title}</strong>
              <ArrowRight size={16} aria-hidden />
            </button>
          ))}
        </div>
      ) : (
        <>
          <div className="st-guide-path">
            <select aria-label="Guide" value={current.key} onChange={(e) => jump(e.target.value)}>
              {data.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </select>
            <select
              aria-label="Guide section"
              value={section.id}
              onChange={(e) => jump(current.key + "#" + e.target.value)}
            >
              {current.sections.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
            </select>
          </div>
          <div className="st-between">
            <small>
              <BookOpen size={13} aria-hidden /> Offline guide · {version}
            </small>
            {trail.length > 0 && (
              <button className="st-link" onClick={() => jump(trail.at(-1)!, true)}>
                <ArrowLeft size={14} aria-hidden />
                Back
              </button>
            )}
          </div>
          <article>
            <h3 ref={heading} tabIndex={-1}>
              {section.title}
            </h3>
            {body(section.body, jump)}
          </article>
          <div className="st-between">
            {previous ? (
              <button className="st-btn" onClick={() => jump(address(previous.c, previous.s))}>
                <ArrowLeft size={15} />
                Previous
              </button>
            ) : (
              <span />
            )}
            {next && (
              <button className="st-btn" onClick={() => jump(address(next.c, next.s))}>
                Next
                <ArrowRight size={15} />
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export function Guide({ topic, close }: { topic: string; close: () => void }) {
  const docs = useQuery({
    queryKey: ["atlas-static-guides", version],
    staleTime: Infinity,
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await fetch("/guides.json", { signal });
      if (!response.ok) throw Error();
      return shape.parse(await response.json());
    },
  });
  return (
    <Modal title="Atlas guide" close={close} wide>
      {docs.data ? (
        <Reader data={docs.data} topic={topic} />
      ) : docs.isError ? (
        <p role="alert">
          Couldn’t open the local guide.{" "}
          <button className="st-link" onClick={() => void docs.refetch()}>
            Retry
          </button>
        </p>
      ) : (
        <p role="status">Opening the local guide…</p>
      )}
    </Modal>
  );
}
