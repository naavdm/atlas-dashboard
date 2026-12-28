// Read only the release documentation listed here. The app renders a restricted
// set of Markdown tokens as React text. No raw HTML, scripts or embedded images.
import { readFile } from "node:fs/promises";
import { posix } from "node:path";

const articles = {
  start: ["docs/start.md", "Getting started"],
  connected: ["desktop/CONNECTED.md", "Connected mode and device pairing"],
  hosting: ["host/README.md", "Linux host service"],
  tracking: ["docs/tracking.md", "Projects, tasks and usage"],
  integrations: ["docs/integrations.md", "Connecting tools"],
  quota: ["docs/quota.md", "AI quota"],
  usage: ["docs/api-usage.md", "Importing AI usage"],
  agents: ["docs/agent-feeds.md", "Agents and MCP"],
  wearables: ["docs/wearables.md", "Digital Twin"],
  widgets: ["docs/widgets.md", "Widget builder"],
  recovery: ["docs/recovery.md", "Backups and recovery"],
  changes: ["RELEASE_NOTES.md", "Release notes"],
  readme: ["README.md", "Installation and source"],
  testing: ["docs/testing.md", "Testing a build"],
  development: ["docs/development.md", "Extending Atlas"],
  license: ["LICENSE", "MIT license"],
  brand: ["BRANDING.md", "Branding"],
  notices: ["THIRD_PARTY.md", "Third-party notices"],
};

const slug = (s) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\d\s_-]/gu, "")
    .trim()
    .replace(/\s+/g, "-");
export async function makeGuide(root = new URL("./", import.meta.url)) {
  const paths = new Map(Object.entries(articles).map(([k, [file]]) => [file, k]));
  const links = [];
  const chapters = [];
  for (const [key, [file, label]] of Object.entries(articles)) {
    const raw = (await readFile(new URL(file, root), "utf8")).trim().replaceAll("\r\n", "\n");
    const sections = [];
    let section,
      code = false;
    for (const line of (file === "LICENSE" ? "# MIT license\n\n" + raw : raw).split("\n")) {
      if (!code && /^!\[/.test(line)) continue;
      const heading = !code && line.match(/^#{1,3} (.+)$/);
      if (heading) {
        const title = heading[1];
        if (sections.some((s) => s.id === slug(title)))
          throw Error("Duplicate heading " + title + " in " + file);
        section = { id: slug(title), title, lines: [] };
        sections.push(section);
        continue;
      }
      if (!section) throw Error("Missing first heading in " + file);
      const content = code
        ? line
        : line.replace(/\]\(([^)]+)\)/g, (_, href) => {
            if (href.startsWith("https://")) {
              const url = new URL(href);
              if (url.username || url.password) throw Error("Unsafe link in " + file);
              return _;
            }
            const [relative, anchor] = href.split("#");
            const path = relative ? posix.join(posix.dirname(file), relative) : file;
            const id = paths.get(path);
            if (!id) throw Error("Check offline link " + href + " in " + file);
            if (anchor) links.push([id, anchor]);
            return "](guide:" + id + (anchor ? "#" + anchor : "") + ")";
          });
      if (line.startsWith("```")) code = !code;
      section.lines.push(content);
    }
    if (code) throw Error("Unclosed code block " + file);
    // Show a chapter intro together with its first section if it would otherwise be empty.
    if (sections.length > 1 && !sections[0].lines.join("").trim()) sections.shift();
    if (!sections.length) throw Error("Empty guide " + key);
    for (const part of sections) {
      if (!part.lines.join("").trim()) throw Error("Empty section in " + file + " · " + part.title);
    }
    chapters.push({
      key,
      label,
      sections: sections.map(({ lines, ...meta }) => ({ ...meta, body: lines.join("\n").trim() })),
    });
  }
  for (const [key, anchor] of links)
    if (!chapters.find((c) => c.key === key)?.sections.some((s) => s.id === anchor))
      throw Error("Check offline anchor " + key + "#" + anchor);
  return chapters;
}
