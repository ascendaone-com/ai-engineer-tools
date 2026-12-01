import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The skill is instruction text, so the lines that keep it inside its remit
// (ask only at the three boundaries, show the app's text verbatim, add
// nothing, write only on the person's choice, stay silent without the tools)
// are the code, and these are the tests of that code.

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const skill = fs.readFileSync(
  path.join(root, "skills/ascenda-founder-moments/SKILL.md"),
  "utf8"
);

function frontmatter(content) {
  const match = content.match(/^---\n([\s\S]*?)\n---/);
  assert.ok(match, "expected a --- delimited frontmatter block");
  const fields = {};
  for (const line of match[1].split("\n")) {
    const sep = line.indexOf(":");
    if (sep === -1) continue;
    fields[line.slice(0, sep).trim()] = line.slice(sep + 1).trim();
  }
  return fields;
}

test("frontmatter names the skill and describes when it triggers", () => {
  const fm = frontmatter(skill);
  assert.equal(fm.name, "ascenda-founder-moments");
  assert.ok(fm.description.length > 80);
  assert.match(fm.description, /check_founder_moment/);
  assert.match(fm.description, /verbatim/);
  assert.equal(fm.license, "Apache-2.0");
});

test("the skill directory name matches the frontmatter name", () => {
  const dirs = fs
    .readdirSync(path.join(root, "skills"), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name);
  assert.ok(dirs.includes(frontmatter(skill).name));
});

test("it stays quiet when the tools are absent or a call fails", () => {
  assert.match(skill, /this skill does nothing/);
  assert.match(skill, /Don't mention Ascenda/);
  assert.match(skill, /a call that fails or times out/);
});

test("it names exactly the three events the tool accepts", () => {
  const events = ["session_start", "new_project", "agent_launch"];
  for (const event of events) {
    assert.match(skill, new RegExp("\\| `" + event + "` \\|"), event);
  }
  const rows = (skill.match(/^\| `[a-z_]+` \|/gm) ?? []).filter(
    (row) => row !== "| `event` |"
  );
  assert.equal(rows.length, events.length);
  assert.match(skill, /Ask before the launch, not after/);
  assert.match(skill, /Ask once per boundary/);
});

test("a null prompt means silence", () => {
  assert.match(skill, /When `prompt` is null, say nothing/);
});

test("a prompt is shown verbatim, once, with its options and nothing added", () => {
  assert.match(skill, /Show `text` exactly as given/);
  assert.match(skill, /Don't\s+reword it/);
  assert.match(skill, /`options`/);
  assert.match(skill, /Add nothing of your own/);
  assert.match(skill, /nothing about what state the person is in/);
  assert.match(skill, /Don't\s+raise the prompt again this session/);
});

test("it writes only on the option the person picked", () => {
  assert.match(skill, /`record_rule_override` with that `ruleId`/);
  assert.match(skill, /Call `park_idea`/);
  assert.match(skill, /Never call `record_rule_override` or `park_idea` on your own judgement/);
});

test("it says an idea is saved only when the app says so", () => {
  assert.match(skill, /`saved: true`/);
  assert.match(skill, /If `saved` is false, or the call fails, don't say it's saved/);
  assert.match(skill, /Hand them\s+the note to copy/);
});

test("it never recites the week unasked", () => {
  assert.match(skill, /`get_founder_week`/);
  assert.match(skill, /don't recite it/);
});

test("it checks its own words against the vocabulary list", () => {
  assert.match(skill, /describes \*\*the work\*\*/);
  assert.match(skill, /banned-vocabulary\.txt/);
});
