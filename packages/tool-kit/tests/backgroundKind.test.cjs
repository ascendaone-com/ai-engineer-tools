const { test } = require("node:test");
const assert = require("node:assert/strict");
const { classifyBackgroundKind, classifyWorkMilestone } = require("../out/index.js");

const CASES = {
  ci: [
    "gh pr checks 5 --watch --interval 30",
    "cd repo && GH_TOKEN=x gh run watch 12 --exit-status",
    'while [ "$(gh run view 12 --json status -q .status)" != "completed" ]; do sleep 20; done',
    "until gh pr checks 5 | grep -q pass; do sleep 30; done",
    "gh api repos/o/r/commits/abc/check-runs",
    "scripts/ci-wait.sh 757",
    'until [ "$(gh pr view 5 --json statusCheckRollup)" ]; do sleep 5; done'
  ],
  merge: [
    "gh pr merge 5 --squash",
    "gh pr merge 5 --auto",
    "gh pr checks 5 --watch && gh pr merge 5 --squash",
    "bash scripts/ci-wait.sh 759 --merge",
    'until [ "$(gh pr view 5 --json state -q .state)" = "MERGED" ]; do sleep 30; done'
  ],
  local_checks: ["npm test", "cd app && npm run build > out.log 2>&1", "scripts/ci-local.sh; echo done", "./scripts/verify"],
  other: ["npm run dev", "sleep 600", "echo 'gh pr checks 5'", "cat ci-wait.log", "cd test && ls", "gh pr view 5 --json title", "", undefined]
};

for (const [kind, commands] of Object.entries(CASES)) {
  test(`background kind: ${kind}`, () => {
    for (const command of commands) assert.equal(classifyBackgroundKind(command), kind, String(command));
  });
}

test("asking for an auto-merge, or taking it back, isn't a merge", () => {
  assert.equal(classifyWorkMilestone("gh pr merge 5 --auto --squash"), undefined);
  assert.equal(classifyWorkMilestone("gh pr merge --squash --auto 5"), undefined);
  assert.equal(classifyWorkMilestone("gh pr merge 5 --disable-auto"), undefined);
  assert.equal(classifyWorkMilestone("gh pr merge 5 --squash"), "pr_merged");
  // The pull request was still opened.
  assert.equal(classifyWorkMilestone("gh pr create --fill && gh pr merge --auto"), "pr_opened");
});
