const { test } = require("node:test");
const assert = require("node:assert/strict");
const { classifyReviewCommand, shellCommandFacts } = require("../out/index.js");

const AGENT = { reviewAction: "agent_review" };
const pr = (reviewOutcome) => ({ reviewAction: "pr_review", ...(reviewOutcome ? { reviewOutcome } : {}) });

test("an agent CLI's review subcommand is an agent review, with no verdict", () => {
  for (const command of [
    "codex review --base main",
    "cd api && codex review --uncommitted",
    "codex exec review --json | tee out.txt",
    "codex -m gpt-5-codex review",
    "OPENAI_API_KEY=x codex review 2>&1"
  ]) assert.deepEqual(classifyReviewCommand(command), AGENT, command);
});

test("gh pr review carries the verdict its flag states", () => {
  assert.deepEqual(classifyReviewCommand("gh pr review 12 --approve"), pr("approved"));
  assert.deepEqual(classifyReviewCommand("gh pr review 12 -r -b 'please fix'"), pr("changes_requested"));
  assert.deepEqual(classifyReviewCommand('GH_TOKEN=x gh pr review --comment --body "approve? --approve"'), pr("commented"));
  assert.deepEqual(classifyReviewCommand("gh pr review 12"), pr());
});

test("gh's -R names a repository and is not a verdict", () => {
  assert.deepEqual(classifyReviewCommand("gh pr review 12 -R acme/api"), pr());
  assert.deepEqual(classifyReviewCommand("gh pr review 12 -R acme/api -a"), pr("approved"));
});

test("a submitted pull request review wins over the agent review before it", () => {
  assert.deepEqual(classifyReviewCommand("codex review && gh pr review 12 --approve"), pr("approved"));
});

test("mentions, prompts, help and other commands are not reviews", () => {
  for (const command of [
    undefined, "", "git commit -m 'codex review'", "echo codex review", "codex review --help",
    "codex exec 'review this diff'", "claude -p 'review this'", "codex resume review",
    "cat <<EOF\ngh pr review 12 --approve\nEOF", "gh pr view 12", "npm run review"
  ]) assert.deepEqual(classifyReviewCommand(command), {}, String(command));
});

test("shellCommandFacts carries review facts beside the others", () => {
  assert.deepEqual(shellCommandFacts("gh pr review 3 --approve && gh pr merge 3"), { milestoneKind: "pr_merged", ...pr("approved") });
});
