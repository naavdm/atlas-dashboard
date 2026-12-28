import test from "node:test";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";
const { decodeNote, noteChecks, sameNote, noteFilename } = await moduleAt("src/shared/note-file.ts");
const bytes = (s) => new TextEncoder().encode(s).buffer;
test("Markdown is a single UTF-8 note, keeps metadata literal and rejects credentials before review", () => {
  assert.deepEqual(
    decodeNote(
      "An idea.MARKDOWN",
      bytes("\ufeff---\r\nDate: Friday\r\n---\r\n![image](https://example.test/a)"),
    ),
    { title: "An idea", body: "---\nDate: Friday\n---\n![image](https://example.test/a)" },
  );
  assert.throws(() => decodeNote("Wrong.html", bytes("hi")), /Markdown/);
  assert.throws(() => decodeNote("Wrong.md", new Uint8Array([0x80]).buffer), /UTF-8/);
  for (const body of ["\x00", "text".repeat(7800)])
    assert.throws(() => decodeNote("Journal.md", bytes(body)), /plain/);
  for (const s of ["password: synthetic-test-value", "Bearer synthetic-code-123"]) {
    assert.throws(() => decodeNote("Journal.md", bytes(s)), /secret/);
    assert.throws(() => decodeNote(s + ".md", bytes("x")), /secret/);
  }
  assert.throws(() => decodeNote("x".repeat(101) + ".md", bytes("test")), /Rename/);
});
test("no path segments, directional override or Windows device names in suggested file names", () => {
  assert.equal(noteFilename("CON"), "_CON.md");
  assert.equal(noteFilename("lpt1.foo"), "_lpt1.foo.md");
  assert.equal(noteFilename(" . "), "Note.md");
  assert.equal(noteFilename("Note 42"), "Note 42.md");
  assert.doesNotMatch(noteFilename("../../SECRET\u202etest?"), /[\/\\?\u202e]/);
  assert(Buffer.byteLength(noteFilename("样".repeat(100))) < 256);
  assert(
    sameNote(
      { title: "P", body: "A\r\nB", project: "Café" },
      { title: " p ", body: "A\nB", project: "Cafe\u0301" },
    ),
  );
});
test("only plain unchecked lines become tasks, deduped per project both within and across imports", () => {
  const body = [
    "---",
    "- [ ] ignored",
    "---",
    "- [x] finished",
    "1. [ ] Do the work",
    "* [ ] Do  the work ",
    "+ [ ] Lower",
    "  - [ ] Another",
    "    - [ ] code",
    "~~~bash",
    "- [ ] secret",
    "~~~",
    "<!--",
    "- [ ] comment",
    "-->",
    "%%",
    "- [ ] comment",
    "%%",
    "```md",
    "- [ ] fixture",
    "```",
    "- [ ] secret: sensitive-marker",
    "- [ ] " + "x".repeat(162),
  ].join("\n");
  assert.deepEqual(
    noteChecks(body, "Atlas", [
      { title: "lower", project: "atlas" },
      { title: "Another", project: "else" },
    ]),
    { items: ["Do the work", "Another"], duplicates: 2, invalid: 2 },
  );
  assert.deepEqual(noteChecks("1) [ ] Idea\n2) [X] Finished", "", []).items, ["Idea"]);
});
