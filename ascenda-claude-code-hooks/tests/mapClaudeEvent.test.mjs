import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyAutonomyMode, classifyModelClass, classifySessionEndReason, classifySubagentType, isNewSessionStart, mapClaudeEvent, milestoneInviting, readSubagentId } from "../dist/mapClaudeEvent.js";

// ── Real payload shapes ────────────────────────────────────────────────────
//
// Captured from a live Claude Code session (27 Jul 2026), not invented. A
// successful call carries `tool_response` (stdout/stderr/interrupted/…) and a
// top-level `duration_ms` — and NO exit code anywhere. A failed call arrives
// on a different hook, PostToolUseFailure, carrying `error` (a string
// beginning "Exit code N\n…") and `is_interrupt`, with no tool_response at
// all. The previous fixtures asserted against `tool_response.exitCode`, a
// shape Claude Code never sends — they passed while the adapter was broken,
// which is why these are captured rather than written.

const okResponse = (over = {}) => ({
  stdout: "ok", stderr: "", interrupted: false, isImage: false, noOutputExpected: false, ...over
});

const failurePayload = (over = {}) => ({
  hook_event_name: "PostToolUseFailure",
  tool_name: "Bash",
  tool_input: { command: "npm test" },
  duration_ms: 251,
  error: "Exit code 1\nnpm error Test failed",
  is_interrupt: false,
  ...over
});

test("SessionStart: startup and resume open a focus session", () => {
  for (const source of ["startup", "resume", undefined]) {
    const events = mapClaudeEvent("SessionStart", source ? { source } : {});
    assert.equal(events.length, 1);
    assert.equal(events[0].eventType, "create_focus_session");
  }
});

// The documented SessionEnd payload: the common fields plus `reason`.
const sessionEndPayload = (over = {}) => ({
  session_id: "abc123",
  transcript_path: "/path/to/transcript.jsonl",
  cwd: "/current/working/directory",
  permission_mode: "default",
  hook_event_name: "SessionEnd",
  reason: "prompt_input_exit",
  ...over
});

test("SessionEnd: closes the session in the same vocabulary the other collectors use", () => {
  const events = mapClaudeEvent("SessionEnd", sessionEndPayload());
  assert.equal(events.length, 1);
  assert.equal(events[0].eventType, "recovery_offline_period");
  assert.equal(events[0].severity, "low");
  assert.equal(events[0].metadata.activity, "session_ended");
  assert.equal(events[0].metadata.host, "claude_code");
  assert.equal(events[0].metadata.sessionEndReason, "prompt_input_exit");
});

test("SessionEnd: each documented reason is carried as itself, clear included", () => {
  for (const reason of ["clear", "resume", "logout", "prompt_input_exit", "other"]) {
    const [event] = mapClaudeEvent("SessionEnd", sessionEndPayload({ reason }));
    assert.equal(event.eventType, "recovery_offline_period", reason);
    assert.equal(event.metadata.sessionEndReason, reason);
  }
});

test("SessionEnd: an unrecognised reason is sent as unknown, and a missing one is omitted", () => {
  assert.equal(mapClaudeEvent("SessionEnd", sessionEndPayload({ reason: "bypass_permissions_disabled" }))[0].metadata.sessionEndReason, "unknown");
  assert.equal(mapClaudeEvent("SessionEnd", sessionEndPayload({ reason: 7 }))[0].metadata.sessionEndReason, "unknown");
  const [bare] = mapClaudeEvent("SessionEnd", sessionEndPayload({ reason: undefined }));
  assert.equal(bare.eventType, "recovery_offline_period", "the end is still sent");
  assert.ok(!("sessionEndReason" in bare.metadata), "no reason reported means no key, not unknown");
});

test("SessionEnd: only the reason leaves, never the transcript path or the posture word", () => {
  const [event] = mapClaudeEvent("SessionEnd", sessionEndPayload());
  const values = JSON.stringify(event);
  assert.ok(!values.includes("transcript"), values);
  assert.ok(!values.includes("abc123"), values);
  assert.deepEqual(Object.keys(event.metadata).filter((k) => k !== "branchHash" && k !== "accountKey").sort(), ["activity", "host", "runtime", "sessionEndReason"]);
});

test("classifySessionEndReason is total and forgiving of case and whitespace", () => {
  assert.equal(classifySessionEndReason(" Logout "), "logout");
  assert.equal(classifySessionEndReason(null), "unknown");
  assert.equal(classifySessionEndReason({}), "unknown");
  assert.equal(classifySessionEndReason(""), "unknown");
});

test("SessionStart: clear and compact are not new sessions", () => {
  assert.deepEqual(mapClaudeEvent("SessionStart", { source: "clear" }), []);
  assert.deepEqual(mapClaudeEvent("SessionStart", { source: "compact" }), []);
});

test("isNewSessionStart matches mapSessionStart's own gate exactly (cli.ts relies on this)", () => {
  assert.equal(isNewSessionStart({ source: "startup" }), true);
  assert.equal(isNewSessionStart({ source: "resume" }), true);
  assert.equal(isNewSessionStart({}), true);
  assert.equal(isNewSessionStart({ source: "clear" }), false);
  assert.equal(isNewSessionStart({ source: "compact" }), false);
});

test("PostToolUse Edit: lines-changed buckets from old_string/new_string, and neither ever leaves the mapper", () => {
  const bigNewText = Array.from({ length: 250 }, (_, i) => `line ${i}`).join("\n");
  const events = mapClaudeEvent("PostToolUse", {
    tool_name: "Edit",
    tool_input: { old_string: "one\ntwo", new_string: bigNewText },
    tool_response: okResponse()
  });
  assert.equal(events[0].metadata.linesChangedBucket, "200+");
  const serialized = JSON.stringify(events);
  assert.ok(!serialized.includes("line 0"), "edited content must never leave the mapper");
});

test("PostToolUse Write: lines-changed buckets from content", () => {
  const events = mapClaudeEvent("PostToolUse", {
    tool_name: "Write",
    tool_input: { content: "a\nb\nc\nd\ne\nf" },
    tool_response: okResponse()
  });
  assert.equal(events[0].metadata.linesChangedBucket, "1-10");
});

test("PostToolUse MultiEdit: lines-changed sums across edits", () => {
  const events = mapClaudeEvent("PostToolUse", {
    tool_name: "MultiEdit",
    tool_input: {
      edits: [
        { old_string: "a", new_string: "a\nb\nc" },
        { old_string: "x", new_string: "x\ny\nz\nw" }
      ]
    },
    tool_response: okResponse()
  });
  // max(1,3) + max(1,4) = 3 + 4 = 7 -> bucket 1-10
  assert.equal(events[0].metadata.linesChangedBucket, "1-10");
});

test("PostToolUse: a write-tool payload with no old_string/new_string/content omits the bucket rather than guessing", () => {
  const events = mapClaudeEvent("PostToolUse", { tool_name: "Edit", tool_response: okResponse() });
  assert.equal(events[0].metadata.linesChangedBucket, undefined);
});

test("UserPromptSubmit: plain prompt -> single creation event", () => {
  const events = mapClaudeEvent("UserPromptSubmit", { prompt: "add a login page" });
  assert.equal(events.length, 1);
  assert.equal(events[0].eventType, "ai_prompt_submitted");
  assert.equal(events[0].severity, "low");
});

test("UserPromptSubmit: the prompt's size bucket rides along, never its text or length", () => {
  const short = mapClaudeEvent("UserPromptSubmit", { prompt: "add a login page" });
  assert.equal(short[0].metadata.promptSizeBucket, "s");
  const pasted = "x".repeat(9000);
  const long = mapClaudeEvent("UserPromptSubmit", { prompt: pasted });
  assert.equal(long[0].metadata.promptSizeBucket, "xl");
  assert.ok(!JSON.stringify(long).includes("9000") && !JSON.stringify(long).includes("xxxx"));
  // Read from the same spellings as the live bus.
  assert.equal(mapClaudeEvent("UserPromptSubmit", { payload: { message: "y".repeat(500) } })[0].metadata.promptSizeBucket, "m");
  // No prompt in the payload: the event still goes, without the key.
  const bare = mapClaudeEvent("UserPromptSubmit", {});
  assert.equal(bare[0].eventType, "ai_prompt_submitted");
  assert.equal("promptSizeBucket" in bare[0].metadata, false);
});

test("UserPromptSubmit: correction prompt adds supervision event, no raw text", () => {
  const events = mapClaudeEvent("UserPromptSubmit", { prompt: "no, that's still wrong - try again" });
  assert.equal(events.length, 2);
  assert.equal(events[1].eventType, "ai_correction_prompt");
  assert.equal(events[1].metadata.reason, "repeated_reprompting");
  const serialized = JSON.stringify(events);
  assert.ok(!serialized.includes("still wrong"), "prompt text must never leave the mapper");
});

test("UserPromptSubmit: a task notification is not a prompt", () => {
  // Claude Code fires UserPromptSubmit when a background subagent finishes,
  // with its report wrapped like this. Ids and text replaced.
  const notification =
    "<task-notification>\n<task-id>a1b2c3</task-id>\n<tool-use-id>toolu_01</tool-use-id>\n" +
    "<status>completed</status>\n<summary>Agent \"count lines\" completed</summary>\n" +
    "<result>no, that's still wrong - try again</result>\n</task-notification>";
  assert.deepEqual(mapClaudeEvent("UserPromptSubmit", { prompt: notification }), []);
  assert.deepEqual(mapClaudeEvent("UserPromptSubmit", { prompt: `\n${notification}` }), []);
  // A person who types the tag partway through a prompt still typed a prompt.
  const typed = mapClaudeEvent("UserPromptSubmit", { prompt: "why did <task-notification> fire?" });
  assert.equal(typed.length, 1);
  assert.equal(typed[0].eventType, "ai_prompt_submitted");
});

test("UserPromptSubmit: a `!` shell command is not a prompt", () => {
  const bash = "<bash-input>git status</bash-input><bash-stdout>clean</bash-stdout>";
  assert.deepEqual(mapClaudeEvent("UserPromptSubmit", { prompt: bash }), []);
  assert.deepEqual(mapClaudeEvent("UserPromptSubmit", { prompt: `\n${bash}` }), []);
  const typed = mapClaudeEvent("UserPromptSubmit", { prompt: "what is <bash-input> for?" });
  assert.equal(typed.length, 1);
  assert.equal(typed[0].eventType, "ai_prompt_submitted");
});

test("PreToolUse: tool call started with sanitised tool name", () => {
  const events = mapClaudeEvent("PreToolUse", { tool_name: "We!rd Name@@" });
  assert.equal(events[0].eventType, "ai_tool_call_started");
  assert.equal(events[0].metadata.toolName, "WerdName");
});

test("PostToolUse: Write/Edit/MultiEdit map to file creation events", () => {
  assert.equal(mapClaudeEvent("PostToolUse", { tool_name: "Write", tool_response: okResponse() })[0].eventType, "ai_file_write");
  assert.equal(mapClaudeEvent("PostToolUse", { tool_name: "Edit", tool_response: okResponse() })[0].eventType, "ai_file_edit");
  assert.equal(mapClaudeEvent("PostToolUse", { tool_name: "MultiEdit", tool_response: okResponse() })[0].eventType, "ai_file_edit");
});

test("PostToolUse: a verification run marks outcome success — the boundary depends on it", () => {
  const events = mapClaudeEvent("PostToolUse", { tool_name: "Bash", tool_input: { command: "npm test" }, tool_response: okResponse(), duration_ms: 4200 });
  assert.equal(events[0].eventType, "editor_verification_activity");
  assert.equal(events[0].metadata.commandClass, "test");
  // The backend derives a verification_pass boundary only from
  // outcome === "success". While inferOutcome returned "unknown" here, the
  // timeline checkpoint cards and get_work_demand_context's checkpoints
  // could never fire from the Claude Code path at all.
  assert.equal(events[0].metadata.outcome, "success");
  assert.equal(events[0].metadata.durationBucket, "0-1m");
});

test("PostToolUse: stderr on a successful call is not a failure", () => {
  // Captured verbatim: a passing command whose stderr carried a shell notice.
  const events = mapClaudeEvent("PostToolUse", {
    tool_name: "Bash",
    tool_input: { command: "npm test" },
    tool_response: okResponse({ stderr: "\nShell cwd was reset to /repo" })
  });
  assert.equal(events[0].metadata.outcome, "success");
});

test("PostToolUseFailure: failed verification bash -> compile_error (risk)", () => {
  const events = mapClaudeEvent("PostToolUseFailure", failurePayload());
  assert.equal(events[0].eventType, "compile_error");
  assert.equal(events[0].severity, "medium");
  assert.equal(events[0].metadata.outcome, "failure");
});

test("PostToolUseFailure: failed non-verification tool -> ai_tool_call_failed", () => {
  const events = mapClaudeEvent("PostToolUseFailure", failurePayload({ tool_input: { command: "ls -la" } }));
  assert.equal(events[0].eventType, "ai_tool_call_failed");
  assert.equal(events[0].metadata.outcome, "failure");
});

test("interrupted: cancelled is not a failure, and never a compile_error", () => {
  // Stopped work is not wrong work — an interrupted test run proved nothing
  // either way, and the user pressing escape is routine, not risk.
  const events = mapClaudeEvent("PostToolUseFailure", failurePayload({ is_interrupt: true }));
  assert.equal(events[0].eventType, "ai_tool_call_failed");
  assert.equal(events[0].severity, "low");
  assert.equal(events[0].metadata.outcome, "cancelled");
  assert.equal(events[0].metadata.reason, "manual_interrupt");
});

test("PostToolUse: generic successful tool -> ai_tool_call_completed", () => {
  const events = mapClaudeEvent("PostToolUse", { tool_name: "Grep", tool_response: okResponse() });
  assert.equal(events[0].eventType, "ai_tool_call_completed");
  assert.equal(events[0].metadata.outcome, "success");
});

test("PreCompact: manual vs auto compression", () => {
  const manual = mapClaudeEvent("PreCompact", { trigger: "manual" });
  assert.equal(manual[0].eventType, "context_compression_manual");
  const auto = mapClaudeEvent("PreCompact", { trigger: "auto" });
  assert.equal(auto[0].eventType, "context_compression_auto");
  assert.equal(auto[0].severity, "high");
});

test("PostCompact: context pressure signal", () => {
  const events = mapClaudeEvent("PostCompact", {});
  assert.equal(events[0].eventType, "context_pressure_high");
});

test("Stop: every turn ends with ai_turn_completed; only long ones add agent_loop_long", () => {
  const short = mapClaudeEvent("Stop", { durationMs: 5 * 60000 });
  assert.deepEqual(short.map((e) => e.eventType), ["ai_turn_completed"]);
  assert.equal(short[0].severity, "low");
  assert.equal(short[0].metadata.durationBucket, "1-5m");

  // The live Stop payload usually carries no duration. The turn still ended.
  const unmeasured = mapClaudeEvent("Stop", { session_id: "s1", stop_hook_active: false });
  assert.deepEqual(unmeasured.map((e) => e.eventType), ["ai_turn_completed"]);
  assert.equal("durationBucket" in unmeasured[0].metadata, false);

  // agent_loop_long goes first: the CLI stops at the first send that isn't
  // accepted, and the long-loop signal must not ride behind the newer type.
  const long = mapClaudeEvent("Stop", { durationMs: 45 * 60000 });
  assert.deepEqual(long.map((e) => e.eventType), ["agent_loop_long", "ai_turn_completed"]);
  assert.equal(long[0].severity, "medium");
  assert.equal(long[1].metadata.durationBucket, "30-60m");
  const veryLong = mapClaudeEvent("Stop", { durationMs: 90 * 60000 });
  assert.equal(veryLong[0].severity, "high");
});

test("Stop: the turn-end event carries no content from the payload", () => {
  const events = mapClaudeEvent("Stop", {
    session_id: "s1",
    cwd: "/nonexistent/secret-project",
    transcript_path: "/nonexistent/secret-project/transcript.jsonl",
    last_assistant_message: "Here is the fix for secret-project",
    stop_hook_active: false,
    permission_mode: "acceptEdits"
  });
  const end = events.find((e) => e.eventType === "ai_turn_completed");
  assert.ok(end);
  assert.equal(end.metadata.autonomyMode, "accept_edits");
  const allowed = new Set(["host", "runtime", "branchHash", "accountKey", "accountKey", "autonomyMode", "durationBucket"]);
  assert.deepEqual(Object.keys(end.metadata).filter((k) => !allowed.has(k)), []);
  assert.equal(JSON.stringify(end).includes("secret"), false, "payload content leaked into the event");
});

test("Stop: background tasks still running ride on ai_turn_completed, and only when listed", () => {
  const [running] = mapClaudeEvent("Stop", {
    session_id: "s1",
    background_tasks: [
      { id: "b1", status: "running", command: "npm run dev -- secret-project" },
      { id: "b2" },
      { id: "b3", status: "completed" }
    ]
  });
  assert.equal(running.eventType, "ai_turn_completed");
  // The entry with no status counts; the one that ended doesn't.
  assert.equal(running.metadata.backgroundTasks, 2);
  assert.equal(JSON.stringify(running).includes("secret"), false, "a task's command leaked into the event");

  const [none] = mapClaudeEvent("Stop", { session_id: "s1", background_tasks: [] });
  assert.equal(none.metadata.backgroundTasks, 0);

  // An older Claude Code lists nothing: no count, never a zero it didn't see.
  const [unlisted] = mapClaudeEvent("Stop", { session_id: "s1" });
  assert.equal("backgroundTasks" in unlisted.metadata, false);
});

test("StopFailure: a halted turn sends ai_turn_halted with the error kind from the error field", () => {
  const [limit] = mapClaudeEvent("StopFailure", { session_id: "s1", error: "rate_limit" });
  assert.equal(limit.eventType, "ai_turn_halted");
  assert.equal(limit.severity, "low");
  assert.equal(limit.metadata.errorKind, "rate_limit");

  // Anything other than rate_limit is an error, a missing field included.
  // The message is never read to decide.
  for (const payload of [{ error: "server_error" }, {}, { last_assistant_message: "rate_limit" }]) {
    const [event] = mapClaudeEvent("StopFailure", { session_id: "s1", ...payload });
    assert.equal(event.eventType, "ai_turn_halted");
    assert.equal(event.metadata.errorKind, "error");
    assert.equal("resumesAt" in event.metadata, false);
  }
});

test("StopFailure: the halted event carries no content from the payload", () => {
  const [event] = mapClaudeEvent("StopFailure", {
    session_id: "s1",
    cwd: "/nonexistent/secret-project",
    transcript_path: "/nonexistent/secret-project/transcript.jsonl",
    error: "rate_limit",
    error_details: { type: "rate_limit", message: "You've hit your limit on secret-project" },
    last_assistant_message: "Half of the fix for secret-project"
  });
  const allowed = new Set(["host", "runtime", "branchHash", "accountKey", "errorKind", "resumesAt"]);
  assert.deepEqual(Object.keys(event.metadata).filter((k) => !allowed.has(k)), []);
  assert.equal(JSON.stringify(event).includes("secret"), false, "payload content leaked into the event");
  assert.equal(JSON.stringify(event).includes("hit your limit"), false, "the error message leaked into the event");
});

test("Notification: the agent stopped and is waiting on the person", () => {
  const [event] = mapClaudeEvent("Notification", { message: "Claude needs your permission to use Bash" });
  assert.equal(event.eventType, "supervision_interruption");
  assert.equal(event.metadata.interruptionKind, "permission_request");
});

test("Notification: an idle wait is a different kind from a permission prompt", () => {
  // Counted apart on purpose. This hook fires for more than permission
  // prompts, so folding them together would report a question count that is
  // partly something else. See interruptionContentGuard.test.mjs.
  const [event] = mapClaudeEvent("Notification", { message: "Claude is waiting for your input" });
  assert.equal(event.metadata.interruptionKind, "idle_prompt");
});

// ── git actions: the boundary signal that never existed ────────────────────
//
// The backend has read a `gitAction` metadata key since the demand view
// shipped, and nothing ever wrote it. So no user could produce a commit or
// push boundary, and `commits_per_day` — the target metric of the
// commit-at-green remedy — was unmeasurable for everyone. These assert the
// write side of that contract, spelling out the exact strings, because the
// consumer is in another repository and cannot be typechecked against.

test("PostToolUse: a successful commit carries gitAction", () => {
  const events = mapClaudeEvent("PostToolUse", {
    tool_name: "Bash",
    tool_input: { command: "git commit -m 'add the thing'" },
    tool_response: okResponse()
  });

  assert.equal(events.length, 1);
  assert.equal(events[0].eventType, "ai_tool_call_completed");
  assert.equal(events[0].metadata.gitAction, "commit");
  // The backend's commit boundary needs gitAction AND outcome success on the
  // same event — asserting both because the consumer is in another repo.
  assert.equal(events[0].metadata.outcome, "success");
});

test("PostToolUse: a push carries gitAction", () => {
  const events = mapClaudeEvent("PostToolUse", {
    tool_name: "Bash",
    tool_input: { command: "git push origin main" },
    tool_response: okResponse()
  });

  assert.equal(events[0].metadata.gitAction, "push");
});

test("PostToolUse: a reversion is marked as rework", () => {
  const events = mapClaudeEvent("PostToolUse", {
    tool_name: "Bash",
    tool_input: { command: "git revert abc1234" },
    tool_response: okResponse()
  });

  assert.equal(events[0].metadata.gitAction, "revert");
  assert.equal(events[0].metadata.activity, "rework_reversion");
});

test("PostToolUseFailure: a failed push is neither a boundary nor rework", () => {
  // A push that did not land moved nothing. Emitting the boundary anyway
  // would credit work that never left the machine. In the real event model
  // this arrives on PostToolUseFailure — a failed push never reaches
  // PostToolUse at all.
  const events = mapClaudeEvent("PostToolUseFailure", failurePayload({
    tool_input: { command: "git push origin main" },
    error: "Exit code 1\nfatal: unable to access remote"
  }));

  assert.equal(events[0].eventType, "ai_tool_call_failed");
  assert.equal(events[0].metadata.gitAction, undefined);
});

test("interrupted push: cancelled is not a boundary either", () => {
  // An interrupted push proved nothing either way — same rule as failure,
  // different outcome label.
  const events = mapClaudeEvent("PostToolUseFailure", failurePayload({
    tool_input: { command: "git push origin main" },
    is_interrupt: true
  }));

  assert.equal(events[0].metadata.outcome, "cancelled");
  assert.equal(events[0].metadata.gitAction, undefined);
});

test("PostToolUse: an ordinary command carries no gitAction key at all", () => {
  const events = mapClaudeEvent("PostToolUse", {
    tool_name: "Bash",
    tool_input: { command: "git status" },
    tool_response: okResponse()
  });

  // Absent, not null: the field is omitted when there is nothing to say,
  // matching every other optional metadata key.
  assert.ok(!("gitAction" in events[0].metadata));
});

// ── The three signals the payload already carried and the mapper dropped ───
//
// `permission_mode`, `model` and `tool_response.userModified` all arrive in
// Claude Code's own payloads — `permission_mode` and `userModified` are in
// this package's captured fixtures — and until now none of them was read.
// `ClaudeHookInput` is a loose Record, so they arrived and were discarded
// without anything raising anywhere: the ingest path is a denylist, so a key a
// collector sends is a key that gets stored, and a key it does not send is
// simply history that was never recorded and cannot be recovered.

test("autonomyMode: every documented permission_mode mirrors upstream, snake-cased", () => {
  // The six values Claude Code documents (hooks reference, 28 Aug 2026), each
  // getting its own token. Snake-casing is the ONLY transformation: the wire
  // vocabulary is auditable against Anthropic's published reference with no
  // translation table in between.
  //
  // `default` is the mode the UI labels *Manual* — it never arrives as
  // "manual", and a mapping written from the UI's vocabulary would have
  // missed the single most common posture entirely. It is safe to keep as
  // `default` because the fallback is `unknown`: a `default` on the wire is
  // always a posture Anthropic reported, never one this mapper invented.
  const expected = {
    plan: "plan",
    default: "default",
    acceptEdits: "accept_edits",
    auto: "auto",
    dontAsk: "dont_ask",
    bypassPermissions: "bypass_permissions"
  };

  for (const [permissionMode, autonomyMode] of Object.entries(expected)) {
    const events = mapClaudeEvent("PostToolUse", {
      tool_name: "Grep",
      permission_mode: permissionMode,
      tool_response: okResponse()
    });
    assert.equal(events[0].metadata.autonomyMode, autonomyMode, `permission_mode "${permissionMode}"`);
  }
});

/**
 * The regression this whole vocabulary change exists to prevent.
 *
 * `auto` and `dontAsk` used to both coarsen to a `delegated` rung. That
 * coarsening is not injective, and `ToolTelemetryEvents` has no retention
 * window and no erasure pathway — so on an append-only corpus, collapsing them
 * at capture is indistinguishable from discarding one of them, permanently.
 * A reader can always pool two tokens; no reader can un-collapse one.
 *
 * Asserted as *distinct*, not merely as two literals, so that any future
 * mapping that reunites them fails here rather than in a dashboard a year on.
 */
test("autonomyMode: auto and dontAsk stay DISTINCT — the collapse is the bug", () => {
  const postureFor = (permissionMode) => mapClaudeEvent("PostToolUse", {
    tool_name: "Grep",
    permission_mode: permissionMode,
    tool_response: okResponse()
  })[0].metadata.autonomyMode;

  const auto = postureFor("auto");
  const dontAsk = postureFor("dontAsk");
  assert.equal(auto, "auto");
  assert.equal(dontAsk, "dont_ask");
  assert.notEqual(auto, dontAsk, "auto and dontAsk must never share a token again");

  // And neither of them may be the retired rung they were fused into.
  assert.notEqual(auto, "delegated");
  assert.notEqual(dontAsk, "delegated");
});

/**
 * The five retired rungs must not reappear anywhere on the wire. The ladder
 * itself is not gone — it lives in `autonomyBand` in tool-kit, derived from
 * the stored token at read time — but no collector may emit it.
 */
test("autonomyMode: no retired ladder rung reaches the wire from any payload", () => {
  const retired = new Set(["planning", "supervised", "edits_auto", "delegated", "unsupervised"]);
  for (const permissionMode of ["plan", "default", "acceptEdits", "auto", "dontAsk", "bypassPermissions", "someFutureMode"]) {
    const emitted = [
      ...mapClaudeEvent("PostToolUse", { tool_name: "Grep", permission_mode: permissionMode, tool_response: okResponse() }),
      ...mapClaudeEvent("UserPromptSubmit", { prompt: "go", permission_mode: permissionMode }),
      ...mapClaudeEvent("Stop", { durationMs: 90 * 60000, permission_mode: permissionMode })
    ];
    for (const event of emitted) {
      assert.ok(!retired.has(event.metadata.autonomyMode), `${permissionMode} → ${event.metadata.autonomyMode}`);
    }
  }
});

test("autonomyMode: a mode Anthropic has not shipped yet becomes unknown and is still sent", () => {
  // The escape hatch that makes mirroring safe: Anthropic's vocabulary may
  // grow, and a new mode must show up as a rising `unknown` count. A dropped
  // field would look exactly like nothing having changed. It is also what
  // keeps `default` honest — the fallback is never `default`, so a `default`
  // on the wire is always a posture that was actually reported.
  const events = mapClaudeEvent("PostToolUse", {
    tool_name: "Grep",
    permission_mode: "someFutureMode",
    tool_response: okResponse()
  });
  assert.equal(events[0].metadata.autonomyMode, "unknown");
});

test("autonomyMode: the classifier is total — non-strings do not crash and do not vanish", () => {
  for (const raw of [7, true, null, {}, [], "", "   "]) {
    assert.equal(classifyAutonomyMode(raw), "unknown", `raw ${JSON.stringify(raw)}`);
  }
});

test("autonomyMode: absent is not unknown — the key is omitted entirely", () => {
  // Two different facts. "This runtime reports no posture" (SessionStart here,
  // Codex's compaction hooks, the VS Code extension whose events are not agent
  // actions at all) must stay distinguishable from "this runtime reported a
  // posture we failed to map", or the second is invisible.
  const events = mapClaudeEvent("PostToolUse", { tool_name: "Grep", tool_response: okResponse() });
  assert.ok(!("autonomyMode" in events[0].metadata));
});

test("autonomyMode: posture is NOT gated on success — a failure and an interrupt keep it", () => {
  // Unlike gitAction/milestoneKind. A call that failed still happened under a
  // posture, and an interrupt is the most interesting posture datum there is:
  // it is a person stepping in. Gating would erase exactly those moments.
  const failed = mapClaudeEvent("PostToolUseFailure", failurePayload({ permission_mode: "bypassPermissions" }));
  assert.equal(failed[0].metadata.outcome, "failure");
  assert.equal(failed[0].metadata.autonomyMode, "bypass_permissions");

  const interrupted = mapClaudeEvent("PostToolUseFailure", failurePayload({ permission_mode: "acceptEdits", is_interrupt: true }));
  assert.equal(interrupted[0].metadata.outcome, "cancelled");
  assert.equal(interrupted[0].metadata.autonomyMode, "accept_edits");
});

test("autonomyMode: rides file, verification and prompt events too", () => {
  const edit = mapClaudeEvent("PostToolUse", {
    tool_name: "Edit",
    permission_mode: "acceptEdits",
    tool_input: { old_string: "a", new_string: "a\nb" },
    tool_response: okResponse()
  });
  assert.equal(edit[0].eventType, "ai_file_edit");
  assert.equal(edit[0].metadata.autonomyMode, "accept_edits");

  const verification = mapClaudeEvent("PostToolUse", {
    tool_name: "Bash",
    permission_mode: "plan",
    tool_input: { command: "npm test" },
    tool_response: okResponse()
  });
  assert.equal(verification[0].eventType, "editor_verification_activity");
  assert.equal(verification[0].metadata.autonomyMode, "plan");

  const prompt = mapClaudeEvent("UserPromptSubmit", { prompt: "no, that's wrong - try again", permission_mode: "default" });
  assert.equal(prompt.length, 2);
  assert.equal(prompt[0].metadata.autonomyMode, "default");
  assert.equal(prompt[1].metadata.autonomyMode, "default", "the correction event carries the posture too");
});

test("autonomyMode: a long agent loop records whether anyone was watching it", () => {
  // A 90-minute loop under `default` is 90 minutes of a person approving
  // every step; the same 90 minutes under `bypass_permissions` is a person who
  // walked away. The event has never been able to tell those apart.
  const events = mapClaudeEvent("Stop", { durationMs: 90 * 60000, permission_mode: "bypassPermissions" });
  assert.equal(events[0].eventType, "agent_loop_long");
  assert.equal(events[0].metadata.autonomyMode, "bypass_permissions");
});

test("modelClass: SessionStart with a model attaches the coarse vendor:tier", () => {
  // Real identifiers from Claude Code's own store, not invented ones.
  const expected = {
    "claude-opus-5": "anthropic:opus",
    "claude-sonnet-5": "anthropic:sonnet",
    "claude-fable-5": "anthropic:fable",
    "claude-haiku-4-5-20251001": "anthropic:haiku",
    "fable": "anthropic:fable"
  };

  for (const [model, modelClass] of Object.entries(expected)) {
    const events = mapClaudeEvent("SessionStart", { source: "startup", model });
    assert.equal(events[0].eventType, "create_focus_session");
    assert.equal(events[0].metadata.modelClass, modelClass, `model "${model}"`);
    // And the raw slug rides beside it, on its own key. The class is a lossy
    // reading of an append-only row: without the slug, the day a tier ships
    // that we have not mapped is a day whose model is gone for good.
    assert.equal(events[0].metadata.modelId, model, `raw slug must travel: ${model}`);
  }
});

/**
 * `modelId` is NOT `primaryModel`, and the separation is deliberate. The
 * importer's `primaryModel` is the dominant model across a whole session,
 * folded out of a transcript after the fact; this is the model at session
 * open, and a mid-session switch is invisible to it. Two measurements under
 * one key would be a column no reader could interpret, so the key a live row
 * writes must never be the importer's.
 */
test("modelId: the live slug takes its own key and never reuses primaryModel", () => {
  const events = mapClaudeEvent("SessionStart", { source: "startup", model: "claude-opus-5" });
  assert.equal(events[0].metadata.modelId, "claude-opus-5");
  assert.ok(!("primaryModel" in events[0].metadata), "primaryModel is the importer's session-dominant model, not this");
});

test("modelClass: an unrecognised identifier whose vendor IS readable keeps the vendor", () => {
  // The certain future: a vendor ships a tier name we have not mapped. Flat
  // `unknown` would make those rows indistinguishable from garbage, losing
  // the vendor — the half that persists, and the half vendor-mix is read
  // from. Coarsening `anthropic:unknown` later is a query; inventing the
  // vendor back is impossible.
  const anthropic = mapClaudeEvent("SessionStart", { source: "startup", model: "claude-quartz-7" });
  assert.equal(anthropic[0].metadata.modelClass, "anthropic:unknown");
  assert.equal(anthropic[0].metadata.modelId, "claude-quartz-7", "and the slug says exactly which one");

  assert.equal(classifyModelClass("claude-quartz-7"), "anthropic:unknown");
  assert.equal(classifyModelClass("us.anthropic.claude-quartz-7-v1:0"), "anthropic:unknown");
  // OpenAI's reasoning line carries no family word at all, so the vendor is
  // read from the `o3` shape and the tier is honestly not placed.
  assert.equal(classifyModelClass("o3-mini"), "openai:unknown");
  assert.equal(classifyModelClass("openai/whatever-next"), "openai:unknown");
  assert.equal(classifyModelClass("publishers/google/models/palm-9"), "google:unknown");
  assert.equal(classifyModelClass("local-foundation-xl"), "local:unknown");
});

test("modelClass: bare unknown is reserved for a string with no readable vendor", () => {
  // `<synthetic>` is a real value in the store and is not a model at all — no
  // vendor to read, so bare `unknown` is the honest answer rather than a
  // vendor guess.
  const events = mapClaudeEvent("SessionStart", { source: "startup", model: "<synthetic>" });
  assert.equal(events[0].metadata.modelClass, "unknown");
  assert.equal(events[0].metadata.modelId, "<synthetic>");

  assert.equal(classifyModelClass("some-model-nobody-has-heard-of"), "unknown");
  assert.equal(classifyModelClass("model-2099-not-yet-invented"), "unknown");
  // Word boundaries still hold: `octopus` is not an Opus session, and with no
  // other vendor marker it has no vendor either.
  assert.equal(classifyModelClass("octopus-1"), "unknown");
});

test("modelClass + modelId: absent model is the normal case, and omits BOTH keys", () => {
  // The docs do not guarantee `model` on SessionStart — it is omitted after
  // /clear and on conversation recovery. No other live hook carries it at
  // all, and there is no $CLAUDE_MODEL. So the null path is the common path,
  // and absence must stay distinguishable from `unknown`.
  const events = mapClaudeEvent("SessionStart", { source: "startup" });
  assert.equal(events.length, 1);
  assert.equal(events[0].eventType, "create_focus_session");
  assert.ok(!("modelClass" in events[0].metadata));
  assert.ok(!("modelId" in events[0].metadata));

  // A whitespace-only slug reported nothing, so it omits both too rather than
  // shipping an empty string that no reader could act on.
  const blank = mapClaudeEvent("SessionStart", { source: "startup", model: "   " });
  assert.ok(!("modelClass" in blank[0].metadata));
  assert.ok(!("modelId" in blank[0].metadata));
});

test("modelClass: object-shaped model payloads are read too", () => {
  // The SessionStart shape has not been captured from a live run the way the
  // PostToolUse shapes were, so both the bare string and the object forms are
  // probed rather than assumed.
  const byId = mapClaudeEvent("SessionStart", { source: "startup", model: { id: "claude-opus-5" } })[0].metadata;
  assert.equal(byId.modelClass, "anthropic:opus");
  assert.equal(byId.modelId, "claude-opus-5");

  const byName = mapClaudeEvent("SessionStart", { source: "startup", model: { display_name: "Sonnet 5" } })[0].metadata;
  assert.equal(byName.modelClass, "anthropic:sonnet");
  assert.equal(byName.modelId, "Sonnet 5");
});

test("modelClass: the clear/compact gate is unchanged — no event, so no model", () => {
  // Not a new rule: mapSessionStart already skipped these as mid-work resets,
  // which happens to be exactly when Claude omits `model` anyway.
  assert.deepEqual(mapClaudeEvent("SessionStart", { source: "clear", model: "claude-opus-5" }), []);
  assert.deepEqual(mapClaudeEvent("SessionStart", { source: "compact", model: "claude-opus-5" }), []);
});

test("modelClass: the classifier keeps absent and unplaceable apart", () => {
  assert.equal(classifyModelClass(undefined), undefined);
  assert.equal(classifyModelClass(""), undefined);
  assert.equal(classifyModelClass("   "), undefined);
  assert.equal(classifyModelClass("some-model-nobody-has-heard-of"), "unknown");
  assert.equal(classifyModelClass("us.anthropic.claude-opus-4-5-v1:0"), "anthropic:opus");
  assert.equal(classifyModelClass("gpt-5-codex"), "openai:gpt");
  assert.equal(classifyModelClass("gemini-3-pro"), "google:gemini");
});

test("userModified: true rides the existing file event, no new event type", () => {
  const events = mapClaudeEvent("PostToolUse", {
    tool_name: "Edit",
    tool_input: { old_string: "a", new_string: "a\nb" },
    tool_response: { ...okResponse(), userModified: true }
  });
  assert.equal(events.length, 1);
  assert.equal(events[0].eventType, "ai_file_edit");
  assert.equal(events[0].metadata.userModified, true);
});

test("userModified: false is sent, not suppressed — a rate needs its denominator", () => {
  // Without the negatives there is a numerator and nothing to divide by.
  const events = mapClaudeEvent("PostToolUse", {
    tool_name: "Write",
    tool_input: { content: "a\nb" },
    tool_response: { ...okResponse(), userModified: false }
  });
  assert.equal(events[0].eventType, "ai_file_write");
  assert.equal(events[0].metadata.userModified, false);
});

test("userModified: absent, and non-boolean, both mean the payload said nothing", () => {
  const absent = mapClaudeEvent("PostToolUse", {
    tool_name: "Edit",
    tool_input: { old_string: "a", new_string: "a\nb" },
    tool_response: okResponse()
  });
  assert.ok(!("userModified" in absent[0].metadata));

  // Payload drift degrades to "not collected" rather than a guessed boolean.
  const drifted = mapClaudeEvent("PostToolUse", {
    tool_name: "Edit",
    tool_input: { old_string: "a", new_string: "a\nb" },
    tool_response: { ...okResponse(), userModified: "yes" }
  });
  assert.ok(!("userModified" in drifted[0].metadata));
});

test("captured fixtures: the shipped examples now produce all three signals they carry", async () => {
  // The fixtures are captured payloads, not written ones. Asserting against
  // them is the closest this suite gets to the real wire: if Claude Code's
  // field names drift, the fixture is what gets recaptured and this fails.
  const { readFile } = await import("node:fs/promises");
  const examples = new URL("../examples/", import.meta.url);

  const edit = JSON.parse(await readFile(new URL("sample-post-tool-use-edit.json", examples), "utf8"));
  const editEvents = mapClaudeEvent("PostToolUse", edit);
  assert.equal(editEvents[0].eventType, "ai_file_edit");
  assert.equal(editEvents[0].metadata.autonomyMode, "default");
  assert.equal(editEvents[0].metadata.userModified, false);

  const bash = JSON.parse(await readFile(new URL("sample-post-tool-use-bash-test-ok.json", examples), "utf8"));
  const bashEvents = mapClaudeEvent("PostToolUse", bash);
  assert.equal(bashEvents[0].eventType, "editor_verification_activity");
  assert.equal(bashEvents[0].metadata.autonomyMode, "default");
});

// A hosted session's transcript never reaches the person's machine, so these
// events are its only record. Every event says which side it came from, read
// from the variable Claude Code sets in its hosted sessions.
test("runtime: every event says local unless Claude Code says it is hosted", () => {
  const saved = process.env.CLAUDE_CODE_REMOTE;
  try {
    delete process.env.CLAUDE_CODE_REMOTE;
    for (const event of mapClaudeEvent("SessionStart", { source: "startup" })) assert.equal(event.metadata.runtime, "local");

    process.env.CLAUDE_CODE_REMOTE = "true";
    const hosted = [
      ...mapClaudeEvent("SessionStart", { source: "startup" }),
      ...mapClaudeEvent("UserPromptSubmit", { prompt: "hello" }),
      ...mapClaudeEvent("PostToolUseFailure", failurePayload())
    ];
    assert.ok(hosted.length >= 3);
    for (const event of hosted) assert.equal(event.metadata.runtime, "cloud", event.eventType);

    for (const value of ["false", "", "0"]) {
      process.env.CLAUDE_CODE_REMOTE = value;
      for (const event of mapClaudeEvent("SessionStart", { source: "startup" })) assert.equal(event.metadata.runtime, "local", value);
    }
  } finally {
    if (saved === undefined) delete process.env.CLAUDE_CODE_REMOTE;
    else process.env.CLAUDE_CODE_REMOTE = saved;
  }
});

// ── Subagents ──────────────────────────────────────────────────────────────
//
// Shapes from Claude Code's hooks reference (checked 8 Oct 2026): both hooks
// carry `agent_id` and `agent_type`; the stop adds `agent_transcript_path`
// and `last_assistant_message`.

test("SubagentStart maps to subagent_started with the id and the class", () => {
  const [event, ...rest] = mapClaudeEvent("SubagentStart", { session_id: "s1", agent_id: "agent-abc123", agent_type: "Explore" });
  assert.equal(rest.length, 0);
  assert.equal(event.eventType, "subagent_started");
  assert.equal(event.severity, "low");
  assert.equal(event.metadata.subagentId, "agent-abc123");
  assert.equal(event.metadata.subagentClass, "explore");
});

test("SubagentStop maps to subagent_stopped and reads neither the message nor the transcript path", () => {
  const [event] = mapClaudeEvent("SubagentStop", {
    session_id: "s1",
    agent_id: "def456",
    agent_type: "my-plugin:reviewer",
    stop_hook_active: false,
    agent_transcript_path: "/Users/x/.claude/projects/p/s1/subagents/agent-def456.jsonl",
    last_assistant_message: "Analysis complete. Found 3 potential issues"
  });
  assert.equal(event.eventType, "subagent_stopped");
  assert.equal(event.metadata.subagentId, "def456");
  assert.equal(event.metadata.subagentClass, "plugin");
  const wire = JSON.stringify(event);
  assert.ok(!wire.includes("Analysis complete"));
  assert.ok(!wire.includes("subagents/"));
  assert.ok(!wire.includes("reviewer"));
});

test("subagentClass is omitted when the payload has no agent_type, and unknown when it isn't a string", () => {
  assert.equal("subagentClass" in mapClaudeEvent("SubagentStart", { agent_id: "a1" })[0].metadata, false);
  assert.equal(mapClaudeEvent("SubagentStart", { agent_id: "a1", agent_type: 7 })[0].metadata.subagentClass, "unknown");
});

test("classifySubagentType is total and never returns any part of a name", () => {
  const cases = [
    ["general-purpose", "general_purpose"],
    ["Explore", "explore"],
    [" Plan ", "plan"],
    ["statusline-setup", "statusline_setup"],
    ["claude-code-guide", "claude_code_guide"],
    ["my-plugin:reviewer", "plugin"],
    ["acme-billing-auditor", "custom"],
    ["", "none"],
    ["   ", "none"],
    [null, "unknown"],
    [42, "unknown"],
    [{ name: "Explore" }, "unknown"]
  ];
  const allowed = new Set(["general_purpose", "explore", "plan", "statusline_setup", "claude_code_guide", "plugin", "custom", "none", "unknown"]);
  for (const [input, expected] of cases) {
    const got = classifySubagentType(input);
    assert.equal(got, expected, JSON.stringify(input));
    assert.ok(allowed.has(got));
  }
});

test("readSubagentId keeps an id and drops anything that isn't one", () => {
  assert.equal(readSubagentId({ agent_id: "agent-abc123" }), "agent-abc123");
  assert.equal(readSubagentId({ agent_id: " def_456 " }), "def_456");
  assert.equal(readSubagentId({}), undefined);
  assert.equal(readSubagentId({ agent_id: "" }), undefined);
  assert.equal(readSubagentId({ agent_id: 12 }), undefined);
  assert.equal(readSubagentId({ agent_id: "/Users/me/secret plan.md" }), undefined);
  assert.equal(readSubagentId({ agent_id: "a".repeat(129) }), undefined);
});

test("an event fired inside a subagent carries its subagentId; one outside carries none", () => {
  const inside = mapClaudeEvent("PreToolUse", { tool_name: "Read", agent_id: "agent-abc123", agent_type: "Explore" })[0];
  assert.equal(inside.metadata.subagentId, "agent-abc123");
  assert.equal("subagentClass" in inside.metadata, false, "the class rides only the start and stop");
  const outside = mapClaudeEvent("PreToolUse", { tool_name: "Read", agent_type: "my-session-agent" })[0];
  assert.equal("subagentId" in outside.metadata, false);
});

// ── MCP milestones, NotebookEdit, typed notifications, patch-based lines ───

test("PostToolUse: a PR opened or merged through an MCP tool carries milestoneKind", () => {
  const opened = mapClaudeEvent("PostToolUse", { tool_name: "mcp__github__create_pull_request", tool_input: { title: "x" }, tool_response: {} });
  assert.equal(opened[0].metadata.milestoneKind, "pr_opened");
  const merged = mapClaudeEvent("PostToolUse", { tool_name: "mcp__github__merge_pull_request", tool_input: {}, tool_response: {} });
  assert.equal(merged[0].metadata.milestoneKind, "pr_merged");
  const failed = mapClaudeEvent("PostToolUseFailure", failurePayload({ tool_name: "mcp__github__merge_pull_request", error: "Exit code 1" }));
  assert.equal(failed[0].metadata.milestoneKind, undefined);
});

test("milestoneInviting: an MCP merge invites a debrief, an MCP PR open does not", () => {
  assert.equal(milestoneInviting({ tool_name: "mcp__github__merge_pull_request", tool_response: {} }), true);
  assert.equal(milestoneInviting({ tool_name: "mcp__github__create_pull_request", tool_response: {} }), false);
});

test("PostToolUse: NotebookEdit counts as an edit with a line bucket", () => {
  const events = mapClaudeEvent("PostToolUse", {
    tool_name: "NotebookEdit",
    tool_input: { notebook_path: "a.ipynb", new_source: Array.from({ length: 250 }, (_, i) => `x${i}`).join("\n"), edit_mode: "replace" },
    tool_response: {}
  });
  assert.equal(events[0].eventType, "ai_file_edit");
  assert.equal(events[0].metadata.linesChangedBucket, "200+");
});

test("Notification: the typed field decides, wording is the fallback", () => {
  const kind = (input) => mapClaudeEvent("Notification", input)[0].metadata.interruptionKind;
  assert.equal(kind({ notification_type: "permission_prompt", message: "hello" }), "permission_request");
  assert.equal(kind({ notification_type: "elicitation_dialog", message: "hello" }), "input_request");
  assert.equal(kind({ notification_type: "idle_prompt", message: "needs your permission" }), "idle_prompt");
  assert.equal(kind({ notification_type: "auth_success", message: "permission granted" }), "other");
  assert.equal(kind({ message: "Claude needs your permission to use Bash" }), "permission_request");
  assert.equal(kind({ message: "Claude is waiting for your input" }), "idle_prompt");
});

const patchLines = (n) => Array.from({ length: n }, (_, i) => `+line ${i}`);

test("PostToolUse: lines changed come from the result's structuredPatch when present", () => {
  // An overwriting Write: the input is 300 lines, the diff touched 12 of them.
  const overwrite = mapClaudeEvent("PostToolUse", {
    tool_name: "Write",
    tool_input: { file_path: "a.ts", content: Array.from({ length: 300 }, () => "x").join("\n") },
    tool_response: { type: "update", structuredPatch: [{ lines: [" ctx", ...patchLines(6), "-old", "-old2", "-old3", "-old4", "-old5", "-old6"] }] }
  });
  assert.equal(overwrite[0].metadata.linesChangedBucket, "10-50");
  // replace_all: one old/new pair in the input, many hunks in the result.
  const many = mapClaudeEvent("PostToolUse", {
    tool_name: "Edit",
    tool_input: { file_path: "a.ts", old_string: "a", new_string: "b", replace_all: true },
    tool_response: { structuredPatch: Array.from({ length: 30 }, () => ({ lines: ["-a", "+b"] })) }
  });
  assert.equal(many[0].metadata.linesChangedBucket, "50-200");
});

test("PostToolUse: a new file's empty patch falls back to the input estimate", () => {
  const events = mapClaudeEvent("PostToolUse", {
    tool_name: "Write",
    tool_input: { file_path: "a.ts", content: Array.from({ length: 250 }, () => "x").join("\n") },
    tool_response: { type: "create", structuredPatch: [] }
  });
  assert.equal(events[0].metadata.linesChangedBucket, "200+");
});

test("PostToolUse: a review command carries its kind and verdict, never its text", () => {
  const run = (command) => mapClaudeEvent("PostToolUse", {
    tool_name: "Bash", tool_input: { command }, tool_response: { stdout: "", stderr: "", interrupted: false }
  })[0];
  assert.equal(run("codex review --base secret-branch").metadata.reviewAction, "agent_review");
  const verdict = run("gh pr review 12 --request-changes -b 'secret reason'");
  assert.equal(verdict.metadata.reviewAction, "pr_review");
  assert.equal(verdict.metadata.reviewOutcome, "changes_requested");
  assert.ok(!JSON.stringify([run("codex review --base secret-branch"), verdict]).includes("secret"));
  const failed = mapClaudeEvent("PostToolUseFailure", failurePayload({ tool_name: "Bash", tool_input: { command: "gh pr review 12 --approve" }, error: "Exit code 1" }))[0];
  assert.equal("reviewAction" in failed.metadata, false);
});
