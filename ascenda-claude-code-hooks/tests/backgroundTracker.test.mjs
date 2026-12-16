import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { advanceBackground, emptyBackgroundState, readTaskEnd, trackBackground, STALE_TASK_MS } from "../dist/backgroundTracker.js";
import { advanceWait, emptyWaitState } from "../dist/waitTracker.js";
import { mapClaudeEvent, milestoneInviting } from "../dist/mapClaudeEvent.js";

const launch = (id, command, tool = "Bash") => ({
  session_id: "s1",
  tool_name: tool,
  duration_ms: 40,
  tool_input: { command },
  tool_response: tool === "Monitor" ? { taskId: id, timeoutMs: 1000, persistent: false } : { stdout: "", stderr: "", interrupted: false, backgroundTaskId: id }
});
// The shape Claude Code sends, with ids and text replaced.
const ended = (id, status = "completed", summary = "Background command \"secret\" completed (exit code 0)") => ({
  session_id: "s1",
  prompt: `<task-notification>\n<task-id>${id}</task-id>\n<tool-use-id>toolu_01</tool-use-id>\n<output-file>/secret/out</output-file>\n<status>${status}</status>\n<summary>${summary}</summary>\n</task-notification>`
});
const running = { session_id: "s1", background_tasks: [{ id: "x", status: "running" }] };

/** Runs [time, hook, input] steps and returns every finished task. */
function play(steps) {
  let state = emptyBackgroundState();
  const finished = [];
  for (const [now, hook, input] of steps) {
    const r = advanceBackground(state, hook, input, now);
    state = r.state;
    if (r.finished) finished.push(r.finished);
  }
  return { finished, state };
}

test("a CI watch is timed from launch, and its idle part from the Stop", () => {
  const { finished, state } = play([
    [0, "PostToolUse", launch("b1", "gh pr checks 5 --watch")],
    [10_000, "Stop", running],
    [490_000, "UserPromptSubmit", ended("b1")]
  ]);
  assert.deepEqual(finished, [{ toolName: "Bash", kind: "ci", commandClass: "unknown", outcome: "success", runMs: 490_000, waitMs: 480_000 }]);
  assert.deepEqual(state.tasks, {});
});

test("time the agent spent on another prompt isn't waiting", () => {
  const { finished } = play([
    [0, "PostToolUse", launch("b1", "gh run watch 9")],
    [1_000, "Stop", running],
    [61_000, "UserPromptSubmit", { prompt: "meanwhile, fix the typo" }],
    [101_000, "Stop", running],
    [131_000, "UserPromptSubmit", ended("b1", "failed")]
  ]);
  assert.equal(finished[0].waitMs, 90_000);
  assert.equal(finished[0].runMs, 131_000);
  assert.equal(finished[0].outcome, "failure");
});

test("no Stop seen means no wait, and a halted turn isn't waiting on the task", () => {
  assert.equal("waitMs" in play([[0, "PostToolUse", launch("b1", "npm test")], [5, "UserPromptSubmit", ended("b1")]]).finished[0], false);
  const halted = play([
    [0, "PostToolUse", launch("b1", "npm test")],
    [1, "StopFailure", { error: "rate_limit" }],
    [9_000, "UserPromptSubmit", ended("b1")]
  ]);
  assert.equal("waitMs" in halted.finished[0], false);
});

test("a Monitor is followed too, and its events aren't its end", () => {
  const event = { prompt: "<task-notification>\n<task-id>m1</task-id>\n<summary>Monitor event: \"x\"</summary>\n<event><status>completed</status></event>\n</task-notification>" };
  const { finished } = play([
    [0, "PostToolUse", launch("m1", 'until [ "$(gh pr view 5 --json state -q .state)" = "MERGED" ]; do sleep 30; done', "Monitor")],
    [1_000, "Stop", running],
    [2_000, "UserPromptSubmit", event],
    [3_000, "Stop", running],
    [5_000, "UserPromptSubmit", ended("m1")]
  ]);
  assert.equal(finished.length, 1);
  assert.equal(finished[0].kind, "merge");
  assert.equal(finished[0].waitMs, 3_000);
});

test("tasks that finished mid-turn, went stale or were never launched here send nothing", () => {
  assert.deepEqual(play([[0, "PostToolUse", launch("b1", "npm test")], [1, "Stop", { background_tasks: [] }]]).state.tasks, {});
  assert.equal(play([[0, "PostToolUse", launch("b1", "npm test")], [STALE_TASK_MS + 1, "UserPromptSubmit", ended("b1")]]).finished.length, 0);
  assert.equal(play([[0, "UserPromptSubmit", ended("b9")]]).finished.length, 0);
  assert.equal(play([[0, "UserPromptSubmit", ended("constructor")]]).finished.length, 0);
});

test("only a notification's own id and status are read", () => {
  assert.deepEqual(readTaskEnd(ended("b1", "stopped").prompt), { id: "b1", outcome: "cancelled" });
  assert.equal(readTaskEnd("<task-notification><task-id>b1</task-id><summary><status>completed</status></summary></task-notification>"), undefined);
  assert.equal(readTaskEnd(`look: ${ended("b1").prompt}`), undefined);
});

test("the launch claims no result, length, git action or merge", () => {
  for (const command of ["npm test", "git push", "gh pr merge 5 --squash"]) {
    const [event, ...rest] = mapClaudeEvent("PostToolUse", launch("b1", command));
    assert.deepEqual(rest, []);
    assert.equal(event.eventType, "ai_tool_call_completed");
    assert.equal(event.metadata.outcome, "unknown");
    for (const key of ["durationBucket", "gitAction", "milestoneKind"]) assert.equal(key in event.metadata, false, `${command}: ${key}`);
    assert.equal(milestoneInviting(launch("b1", command)), false);
  }
});

const finish = (command, status) => {
  const { finished } = play([[0, "PostToolUse", launch("b1", command)], [1_000, "Stop", running], [301_000, "UserPromptSubmit", ended("b1", status)]]);
  return mapClaudeEvent("UserPromptSubmit", ended("b1", status), { finishedTask: finished[0] });
};

test("a background test reports its result when it finishes, ahead of the new event", () => {
  const passed = finish("npm test", "completed");
  assert.deepEqual(passed.map((e) => e.eventType), ["editor_verification_activity", "background_task_ended"]);
  assert.equal(passed[0].metadata.outcome, "success");
  assert.equal(passed[0].metadata.durationBucket, "5-10m");
  assert.equal(passed[1].metadata.backgroundKind, "local_checks");
  assert.equal(passed[1].metadata.waitMs, 300_000);

  assert.deepEqual(finish("npm test", "failed").map((e) => e.eventType), ["compile_error", "background_task_ended"]);
  assert.deepEqual(finish("npm test", "stopped").map((e) => e.eventType), ["background_task_ended"]);
});

test("a merge is claimed at the finish, and only if it succeeded", () => {
  assert.equal(finish("gh pr merge 5 --squash", "completed")[0].metadata.milestoneKind, "pr_merged");
  assert.equal("milestoneKind" in finish("gh pr merge 5 --squash", "failed")[0].metadata, false);
  assert.equal("milestoneKind" in finish("gh pr merge 5 --auto", "completed")[0].metadata, false);
});

test("no command, path or summary reaches the events or the state file", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ascenda-bg-"));
  const saved = process.env.ASCENDA_STATE_DIR;
  process.env.ASCENDA_STATE_DIR = dir;
  try {
    trackBackground("PostToolUse", launch("b1", "cd /secret && npm test -- secret"), 0);
    const file = path.join(dir, "claude-background-s1.json");
    assert.equal(fs.readFileSync(file, "utf8").includes("secret"), false);
    trackBackground("Stop", running, 1_000);
    const finishedTask = trackBackground("UserPromptSubmit", ended("b1"), 2_000);
    assert.equal(finishedTask.waitMs, 1_000);
    assert.equal(fs.existsSync(file), false, "nothing open leaves no file");
    assert.equal(JSON.stringify(mapClaudeEvent("UserPromptSubmit", ended("b1"), { finishedTask })).includes("secret"), false);
    // A subagent's task reports to the subagent.
    trackBackground("PostToolUse", { ...launch("b2", "npm test"), agent_id: "a1" }, 0);
    assert.equal(fs.existsSync(file), false);
  } finally {
    if (saved === undefined) delete process.env.ASCENDA_STATE_DIR;
    else process.env.ASCENDA_STATE_DIR = saved;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a background task finishing isn't the person coming back", () => {
  const idle = advanceWait(emptyWaitState(), "Notification", { notification_type: "idle_prompt" }, 0).state;
  const woken = advanceWait(idle, "UserPromptSubmit", ended("b1"), 480_000);
  assert.deepEqual(woken.events, []);
  assert.equal(woken.state.waits.idle_prompt, undefined);
  // A typed prompt still is.
  assert.equal(advanceWait(idle, "UserPromptSubmit", { prompt: "carry on" }, 480_000).events.length, 1);
});

test("a background review is claimed at the finish, and only if it succeeded", () => {
  assert.equal("reviewAction" in mapClaudeEvent("PostToolUse", launch("b1", "codex review --base main"))[0].metadata, false);
  assert.equal(finish("codex review --base main", "completed")[0].metadata.reviewAction, "agent_review");
  assert.equal("reviewAction" in finish("codex review --base main", "failed")[0].metadata, false);
});
