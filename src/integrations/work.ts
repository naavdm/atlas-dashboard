import { counted } from "../shared/wording";
import { commitDay } from "../shared/repository-activity";
import type { ExternalItem } from "../shared/connections";
import {
  clean,
  due,
  item,
  list,
  maybe,
  object,
  safeUrl,
  SourceFailure,
  type Context,
  type Obj,
} from "./common";

const cursor = (v: unknown) => {
  if (typeof v !== "string" || !v || v.length > 16384)
    throw new SourceFailure("Invalid or missing page cursor.");
  return v;
};

export async function trello({ target, get, warnings }: Context) {
  const board = "https://api.trello.com/1/boards/" + target;
  const lists = new Map<string, string>();
  try {
    for (const l of list(await get(board + "/lists?fields=name&filter=open")))
      lists.set(String(l.id), clean(l.name, 48));
  } catch {
    warnings.push("List names unavailable.");
  }
  const cards = list(await get(board + "/cards?filter=open&fields=name,url,due,dueComplete,closed,idList"));
  if (cards.length >= 1000) warnings.push("Showing up to 1,000 cards. Some lists may be incomplete.");
  const items = cards
    .slice(0, 1000)
    .filter((c) => !c.closed && !c.dueComplete)
    .map((c) =>
      item("task", c.name, c.id, {
        project: lists.get(String(c.idList)) ?? "",
        due: due(c.due),
        url: safeUrl(c.url),
        detail: "Trello card",
      }),
    );
  return { summary: counted(items.length, "open card") + " in view", items };
}

export async function jira({ target, get, warnings }: Context) {
  const items: ExternalItem[] = [];
  let next = "";
  for (let page = 0; page < 5; page++) {
    const endpoint = new URL("https://api.atlassian.com/ex/jira/" + target + "/rest/api/3/search/jql");
    endpoint.searchParams.set(
      "jql",
      "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC",
    );
    endpoint.searchParams.set("fields", "summary,project,status,duedate,priority");
    endpoint.searchParams.set("maxResults", "100");
    if (next) endpoint.searchParams.set("nextPageToken", next);
    const data = object(await get(endpoint.href));
    for (const issue of list(data.issues)) {
      const f = object(issue.fields);
      if (maybe(maybe(f.status).statusCategory).key === "done") continue;
      items.push(
        item("issue", f.summary, issue.id, {
          due: due(f.duedate),
          project: clean(maybe(f.project).name, 48),
          detail: [clean(issue.key, 50), clean(maybe(f.status).name, 48), clean(maybe(f.priority).name, 48)]
            .filter(Boolean)
            .join(" · "),
        }),
      );
    }
    if (data.isLast === true || (!data.nextPageToken && data.isLast !== false)) {
      next = "";
      break;
    }
    next = cursor(data.nextPageToken);
  }
  if (next) warnings.push("Showing the first five pages of assigned Jira issues.");
  return { summary: counted(items.length, "assigned issue") + " in view", items };
}

// Do not infer completion from the language, colour or name of a custom status.
// A user can explicitly map a checkbox property and a date property.
function property(properties: Obj, name: string, type: string) {
  const p = Object.hasOwn(properties, name) ? maybe(properties[name]) : {};
  if (p.type !== type) throw new SourceFailure("Check the mapped Notion property names and types.");
  return p[type];
}
export async function notion({ target, get, config, warnings }: Context) {
  const items: ExternalItem[] = [];
  let next = "",
    skipped = 0;
  for (let page = 0; page < 5; page++) {
    const data = object(
      await get(
        "https://api.notion.com/v1/data_sources/" + target + "/query",
        JSON.stringify({ page_size: 100, ...(next ? { start_cursor: next } : {}) }),
      ),
    );
    for (const row of list(data.results)) {
      if (row.archived || row.in_trash || row.object !== "page") continue;
      const props = object(row.properties);
      if (config.doneField) {
        const completed = property(props, config.doneField, "checkbox");
        if (typeof completed !== "boolean") throw new SourceFailure("Missing Notion completion value.");
        if (completed) continue;
      }
      const fields = Object.values(props).map(object);
      const titleField = fields.find((p) => p.type === "title");
      const title = titleField
        ? list(titleField.title)
            .map((v) => clean(v.plain_text))
            .join("")
            .trim()
        : "";
      if (!title) {
        skipped++;
        continue;
      }
      const status = fields.find((p) => p.type === "status");
      const when = config.dateField ? maybe(property(props, config.dateField, "date")).start : null;
      items.push(
        item("task", title, row.id, {
          due: due(when),
          detail: clean(maybe(status?.status).name) || "Notion page",
          url: safeUrl(row.url),
          state: config.doneField ? "open" : "unknown",
        }),
      );
    }
    if (!data.has_more) {
      next = "";
      break;
    }
    next = cursor(data.next_cursor);
  }
  if (next) warnings.push("Showing the first five pages of Notion records.");
  if (skipped) warnings.push(skipped + " untitled pages skipped.");
  if (!config.doneField)
    warnings.push("All titled pages are included. Map a completion checkbox to hide finished work.");
  return { summary: counted(items.length, "page") + " in view", items };
}

const web = (v: Obj) => safeUrl(maybe(maybe(v.links).html).href);
export async function bitbucket({ target, get, warnings }: Context) {
  const path = "https://api.bitbucket.org/2.0/repositories/" + target;
  const repo = object(await get(path + "?fields=full_name,name,mainbranch.name,links.html.href"));
  const project = clean(repo.name, 48);
  const items: ExternalItem[] = [
    item("status", repo.full_name, target, {
      project,
      url: web(repo),
      state: "passed",
      detail: clean(maybe(repo.mainbranch).name),
    }),
  ];
  let reviews: number | null = null,
    commits: number | null = null;
  try {
    const page = object(
      await get(
        path +
          "/pullrequests?state=OPEN&pagelen=50&fields=next,values.id,values.title,values.links.html.href,values.destination.branch.name",
      ),
    );
    const prs = list(page.values).map((t) =>
      item("review", t.title, t.id, {
        project,
        url: web(t),
        detail: "#" + clean(t.id, 24) + " · " + clean(maybe(maybe(t.destination).branch).name, 100),
      }),
    );
    reviews = prs.length;
    items.push(...prs);
    if (page.next) warnings.push("Showing up to 50 open pull requests.");
  } catch {
    warnings.push("Pull requests unavailable. Check access.");
  }
  try {
    const page = object(
      await get(
        path + "/commits?pagelen=10&fields=values.hash,values.message,values.date,values.links.html.href",
      ),
    );
    const changes = list(page.values).map((c) =>
      item("commit", String(c.message ?? "").split("\n")[0] || clean(c.hash, 12), c.hash, {
        detail: [clean(c.hash, 10), commitDay(c.date)].filter(Boolean).join(" · "),
        url: web(c),
        project,
        state: "passed",
      }),
    );
    items.push(...changes);
    commits = changes.length;
  } catch {
    warnings.push("Commit history unavailable. Check access.");
  }
  return {
    items,
    summary: [
      clean(repo.full_name, 120),
      reviews !== null ? counted(reviews, "open PR") : "",
      commits !== null ? counted(commits, "recent commit") : "",
    ]
      .filter(Boolean)
      .join(" · "),
  };
}
