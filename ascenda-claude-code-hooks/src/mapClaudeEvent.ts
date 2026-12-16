import { backgroundTaskId, classifyCommand, classifyGitAction, classifyReviewCommand, isVerificationCommand, isReworkGitAction, classifyWorkMilestone, classifyMcpWorkMilestone, invitesDebrief, classifyModelClass, classifyEffortClass, claudeCodeModelRoute, modelFieldsFor, withModelOnChange, deriveBranchHashForCwd, deriveForgeKeysForCwd, deriveAccountKey, promptSizeMetadata } from "@ascenda-one/tool-kit";
import type { AutonomyMode, SessionEndReason, SubagentClass } from "@ascenda-one/tool-contract";
import { CLAUDE_HOST, ClaudeHookEventName, ClaudeHookInput, MappedAscendaEvent, claudeRuntime } from "./types.js";
import type { FinishedTask } from "./backgroundTracker.js";
import { countBackgroundTasks, stopFailureKind, usageLimitResumesAt } from "./stopPayload.js";
import { bucketDurationMs, bucketLinesChanged, getNested, getNestedNumber, getNestedString, getNumber, getString, outcomeForHook, looksLikeCorrection } from "./safeExtract.js";

/**
 * Every adapter tags `metadata.host` so one local log or one backend query can
 * separate agents. Claude also has its own `source`, but staying uniform keeps
 * cross-agent queries from needing a special case.
 *
 * `branchHash` is stamped here for the same reason and in the same place: it
 * is a property of every event in the turn, not of any one mapping, and one
 * site cannot drift from another. It comes from the payload's own `cwd` — the
 * payload knows where the work happened; the environment this hook inherits
 * does not have to — and is omitted entirely when no branch is observable
 * (detached HEAD, no checkout, no readable salt). See the derivation in
 * tool-kit for why absence is never an empty string.
 *
 * `runtime` rides on every event for the same reason: a hosted session's
 * transcript never reaches the person's machine, so these events are the only
 * record of it, and a reader comparing them against a history import has to
 * know which rows the import could never have seen. *
 * `subagentId` rides on any event whose hook fired inside a subagent, where
 * Claude Code adds `agent_id` to the payload. A subagent's tool calls then
 * count toward that subagent as well as the session, so a reader can see one
 * still working between its start and stop.
 */
export function mapClaudeEvent(
  hookName: ClaudeHookEventName,
  input: ClaudeHookInput,
  options: ClaudeMapOptions = {}
): MappedAscendaEvent[] {
  const mapped = options.finishedTask ? mapFinishedTask(options.finishedTask, input) : mapEvent(hookName, input);
  const events = withModel(hookName, input, withEffort(hookName, input, mapped, options.lastSentEffortLevel), options);
  // Hooks with no catalog counterpart are the common case on the hot path;
  // don't touch the filesystem to decorate an empty list.
  if (events.length === 0) return events;

  const cwd = getString(input, ["cwd"]) ?? process.cwd();
  const branchHash = deriveBranchHashForCwd(cwd);
  // The unsalted pair a pull request can be matched on. Per event, like the
  // branch digest, because a session can move between branches.
  const { repoKey, branchKey } = deriveForgeKeysForCwd(cwd);
  const accountKey = deriveAccountKey();
  const promptId = readPromptId(input);
  const runtime = claudeRuntime();
  const subagentId = readSubagentId(input);
  return events.map((event) => ({
    ...event,
    metadata: { host: CLAUDE_HOST, runtime, ...(branchHash ? { branchHash } : {}), ...(accountKey ? { accountKey } : {}), ...(repoKey ? { repoKey } : {}), ...(branchKey ? { branchKey } : {}), ...(promptId ? { promptId } : {}), ...(subagentId ? { subagentId } : {}), ...event.metadata }
  }));
}

/** What the mapper needs from the hook state store. The CLI reads it; tests
 * pass it directly, so the mapper itself stays free of file I/O. */
export type ClaudeMapOptions = {
  /** The effort level last sent for this session, if any. */
  lastSentEffortLevel?: string;
  /** The model slug last sent for this session, if any. */
  lastSentModelId?: string;
  /** The background command this hook reports as finished, if it does. */
  finishedTask?: FinishedTask;
  /** The environment the route is read from. Defaults to this process's,
   * which is the one Claude Code started the hook with. */
  env?: NodeJS.ProcessEnv;
};

/**
 * Puts `modelId`, `modelClass` and `modelRoute` on the session's opening
 * event, and again on the first mapped event whose payload reports a model
 * different from the last one sent. Same rule as {@link withEffort}.
 *
 * Today Claude Code reports the model on `SessionStart` only, so in practice
 * the opening event is the only one that carries it. The change check is
 * there so a later build that adds the model to other payloads is read
 * without another release of these hooks, and a mid-session `/model` switch
 * shows up as soon as it does.
 *
 * The route comes from the environment Claude Code started the hook with,
 * read for presence only. See `claudeCodeModelRoute` in tool-kit.
 */
function withModel(
  hookName: ClaudeHookEventName,
  input: ClaudeHookInput,
  events: MappedAscendaEvent[],
  options: ClaudeMapOptions
): MappedAscendaEvent[] {
  if (events.length === 0) return events;
  const raw = readModelIdentifier(input);
  const route = claudeCodeModelRoute(options.env ?? process.env, raw);
  return withModelOnChange(events, modelFieldsFor(raw, route), options.lastSentModelId, hookName === "SessionStart").events;
}

/**
 * The model slug a mapped batch sends, so the CLI can record it as the
 * session's last-sent value. `undefined` when no event in the batch carries
 * one.
 */
export function sentModelId(events: readonly MappedAscendaEvent[]): string | undefined {
  for (const event of events) {
    const id = event.metadata?.modelId;
    if (typeof id === "string" && id) return id;
  }
  return undefined;
}

/**
 * Puts `effortLevel` and `effortClass` on the first mapped event whose payload
 * reports a level, and again when the level differs from the last one sent.
 * Claude Code carries `effort.level` on every tool and turn payload, so without
 * the comparison the same word would ride on every tool call. It leaves it off
 * `SessionStart` and `UserPromptSubmit`, so the first value usually lands on
 * the first tool call.
 *
 * `SessionStart` always sends: a resumed session may have changed level while
 * no hook was watching, and the opening value is the one a reader keys on.
 * A hook that maps to no event can't carry the change, so it waits for the
 * next one that does; the last-sent level only moves when a value goes out.
 *
 * Both keys or neither, like the model pair. No effort on the payload means
 * no keys, which a reader treats as unknown.
 */
function withEffort(
  hookName: ClaudeHookEventName,
  input: ClaudeHookInput,
  events: MappedAscendaEvent[],
  lastSentEffortLevel: string | undefined
): MappedAscendaEvent[] {
  if (events.length === 0) return events;
  const effortLevel = readEffortLevel(input);
  const effortClass = classifyEffortClass(effortLevel);
  if (!effortLevel || effortClass === undefined) return events;
  if (hookName !== "SessionStart" && effortLevel === lastSentEffortLevel) return events;
  const [first, ...rest] = events;
  return [{ ...first, metadata: { ...first.metadata, effortLevel, effortClass } }, ...rest];
}

/**
 * The effort level a mapped batch sends, so the CLI can record it as the
 * session's last-sent value. `undefined` when no event in the batch carries
 * one.
 */
export function sentEffortLevel(events: readonly MappedAscendaEvent[]): string | undefined {
  for (const event of events) {
    const level = event.metadata?.effortLevel;
    if (typeof level === "string" && level) return level;
  }
  return undefined;
}

/**
 * `effort.level` from a hook payload, trimmed. The transcript writes the same
 * setting as a bare top-level string, so that form is read too.
 */
function readEffortLevel(input: ClaudeHookInput): string | undefined {
  const level = getNestedString(input, [["effort", "level"]]) ?? getString(input, ["effort"]);
  const trimmed = level?.trim();
  return trimmed ? trimmed : undefined;
}

function mapEvent(hookName: ClaudeHookEventName, input: ClaudeHookInput): MappedAscendaEvent[] {
  switch (hookName) {
    case "SessionStart": return mapSessionStart(input);
    case "UserPromptSubmit": return mapUserPromptSubmit(input);
    case "PreToolUse": return mapPreToolUse(input);
    // Success and failure arrive on different hooks with different payloads —
    // PostToolUse carries tool_response and no exit code; PostToolUseFailure
    // carries `error`/`is_interrupt` and no tool_response. One mapper handles
    // both so the event vocabulary cannot drift between the two paths.
    case "PostToolUse":
    case "PostToolUseFailure": return mapPostToolUse(hookName, input);
    case "PreCompact": return mapPreCompact(input);
    case "PostCompact": return [{ eventType: "context_pressure_high", severity: "medium", metadata: { trigger: "inferred", reason: "context_limit" } }];
    case "Stop": return mapStop(input);
    case "StopFailure": return mapStopFailure(input);
    case "Notification": return mapNotification(input);
    case "SessionEnd": return mapSessionEnd(input);
    case "SubagentStart": return mapSubagent("subagent_started", input);
    case "SubagentStop": return mapSubagent("subagent_stopped", input);
    case "PermissionRequest": return mapPermission("permission_requested", input);
    case "PermissionDenied": return mapPermission("permission_denied", input);
    default: return [];
  }
}

/**
 * "clear" and "compact" restarts are context resets mid-work, not a new
 * working session — asking "what should this session accomplish" again
 * right after one would be repetitive rather than useful. Exported so
 * cli.ts's context-injection decision uses the exact same rule as the
 * telemetry decision below, rather than a second copy that could drift.
 */
export function isNewSessionStart(input: ClaudeHookInput): boolean {
  const source = getString(input, ["source"]);
  return !source || source === "startup" || source === "resume";
}

/**
 * Whether this PostToolUse just completed a piece of work worth debriefing
 * (H1). Exported so the CLI can decide about the invitation without
 * re-extracting the command — and so the "only completions, only successes"
 * rule has one implementation rather than two that can drift.
 *
 * PostToolUse-only by contract (the CLI's one call site gates on the hook
 * name): a failed merge fires PostToolUseFailure and never gets here, so
 * "only successes" is enforced by the runtime's own event split. The
 * remaining check is for the interrupted case — a merge the user stopped
 * finished nothing, so it asks nothing.
 */
export function milestoneInviting(input: ClaudeHookInput): boolean {
  if (outcomeForHook("PostToolUse", input) !== "success") return false;
  const command = getString(input, ["command"]) ?? getNestedString(input, [["tool_input", "command"], ["input", "command"], ["parameters", "command"]]);
  return invitesDebrief(classifyWorkMilestone(command) ?? classifyMcpWorkMilestone(getToolName(input)));
}

function mapSessionStart(input: ClaudeHookInput): MappedAscendaEvent[] {
  if (!isNewSessionStart(input)) return [];
  // `SessionStart` is the ONLY live hook that can carry a model — no other
  // event has it, and there is no `$CLAUDE_MODEL` in the environment. It is
  // also not guaranteed here (the docs say it is omitted after `/clear` and on
  // conversation recovery), so the absent path is the normal one, not an
  // error. `transcript_path` is on every event and the model is technically
  // recoverable from it — deliberately not done: that would put file I/O on a
  // per-tool-call hot path, against a format the docs say can lag the live
  // conversation.
  //
  // The `startup`/`resume` gate above is unchanged and happens to align with
  // when a model is present at all; `clear`/`compact` are the resets where it
  // is dropped, and they were already skipped for their own reasons.
  //
  // Both keys or neither. `modelId` is the raw slug and `modelClass` the
  // reading of it, and they ship together because a class alone is a lossy
  // derivation written into an append-only corpus: the day Anthropic ships a
  // tier we have not mapped, a row holding only `anthropic:unknown` has lost
  // which model actually ran, permanently. With the slug beside it the
  // coarsening stays recoverable, so the vocabulary can be revised later
  // against history rather than only against new rows.
  //
  // It is `modelId`, not `primaryModel`, and the two must not be fused: the
  // importer's `primaryModel` is the dominant model across a whole session,
  // while this is the model at session open — a mid-session switch is
  // invisible to it. One key holding two different measurements is a column no
  // reader can interpret.
  //
  // Session-grain, so this is one extra field per session, not per event.
  //
  // The pair (and the route) is attached by `withModel`, which always sends
  // it on this event and otherwise only on a change.
  return [{
    eventType: "create_focus_session",
    severity: "low",
    metadata: { activity: "session_started" }
  }];
}

/**
 * The close of a session, in the vocabulary Cursor, Gemini and the IDE
 * extensions already send it: `recovery_offline_period` with `activity:
 * "session_ended"`. Without it a Claude Code session has a start and no end,
 * and the end can only be guessed from whichever event came last.
 *
 * Sent for every reason, `clear` included. Claude Code reports a `/clear` as
 * an end, and this passes that on as reported; the `SessionStart` that
 * follows one is still skipped above as a context reset.
 *
 * The reason is one of Claude Code's own five words. Apart from `cwd`, which
 * every event reads for the branch digest, it's the only field read here.
 */
function mapSessionEnd(input: ClaudeHookInput): MappedAscendaEvent[] {
  const raw = input["reason"];
  return [{
    eventType: "recovery_offline_period",
    severity: "low",
    metadata: {
      activity: "session_ended",
      ...(raw === undefined || raw === null ? {} : { sessionEndReason: classifySessionEndReason(raw) })
    }
  }];
}

/**
 * Claude Code's `SessionEnd` reason onto {@link SessionEndReason}. Total, the
 * same way {@link classifyAutonomyMode} is: a value we don't recognise becomes
 * `unknown` and is still sent, so a sixth upstream reason is visible as a
 * count rather than lost.
 */
export function classifySessionEndReason(raw: unknown): SessionEndReason {
  if (typeof raw !== "string") return "unknown";
  const value = raw.trim().toLowerCase();
  return (SESSION_END_REASONS as readonly string[]).includes(value) ? value as SessionEndReason : "unknown";
}

const SESSION_END_REASONS: readonly SessionEndReason[] = ["clear", "resume", "logout", "prompt_input_exit", "other"];

/**
 * A subagent starting or stopping under this session. The payload's
 * `session_id` is the parent session, and it reaches the wire as `sessionId`
 * like every other event's; `subagentId` is stamped by {@link mapClaudeEvent}.
 * Together they let a reader count the agents running at once.
 *
 * Only `agent_type` is read here, and only to pick a class. The stop payload
 * also carries `last_assistant_message` and `agent_transcript_path`; those are
 * content and a path, and nothing reads them.
 */
function mapSubagent(eventType: "subagent_started" | "subagent_stopped", input: ClaudeHookInput): MappedAscendaEvent[] {
  const raw = input["agent_type"];
  return [{
    eventType,
    severity: "low",
    metadata: raw === undefined || raw === null ? {} : { subagentClass: classifySubagentType(raw) }
  }];
}

/**
 * Claude Code's `agent_type` onto {@link SubagentClass}. Total: every input
 * gives a class, and no part of a name a person wrote comes back out. See the
 * type for what each class covers, including why a built-in agent newer than
 * this table reads as `custom`.
 */
export function classifySubagentType(raw: unknown): SubagentClass {
  if (typeof raw !== "string") return "unknown";
  const value = raw.trim().toLowerCase();
  if (value === "") return "none";
  if (value.includes(":")) return "plugin";
  return BUILT_IN_SUBAGENTS[value] ?? "custom";
}

const BUILT_IN_SUBAGENTS: Record<string, SubagentClass> = {
  "general-purpose": "general_purpose",
  explore: "explore",
  plan: "plan",
  "statusline-setup": "statusline_setup",
  "claude-code-guide": "claude_code_guide"
};

/**
 * The payload's `prompt_id`, when it is one: Claude Code's UUID for the prompt
 * a turn answers, absent before the first user input. Same rule as
 * {@link readSubagentId}: anything that isn't a short run of letters, digits,
 * `-` and `_` isn't an id and is left off rather than sent.
 */
export function readPromptId(input: ClaudeHookInput): string | undefined {
  const raw = input["prompt_id"];
  if (typeof raw !== "string") return undefined;
  const value = raw.trim();
  return /^[A-Za-z0-9_-]{1,128}$/.test(value) ? value : undefined;
}

/**
 * The payload's `agent_id`, when it is one. Claude Code generates these
 * (`agent-abc123`, `def456`), so anything longer than 128 characters or
 * holding anything but letters, digits, `-` and `_` isn't an id and is left
 * off rather than sent.
 */
export function readSubagentId(input: ClaudeHookInput): string | undefined {
  const raw = input["agent_id"];
  if (typeof raw !== "string") return undefined;
  const value = raw.trim();
  return /^[A-Za-z0-9_-]{1,128}$/.test(value) ? value : undefined;
}

/**
 * When a background subagent or task finishes, Claude Code reports it to the
 * session as a new prompt wrapped in `<task-notification>`, and it fires
 * `UserPromptSubmit` like one. Nobody typed it, so it's not a prompt and it
 * can't be a correction. The history importer declines the same lines (by
 * their transcript `origin`, which the hook payload doesn't carry), so live
 * and imported prompt counts agree. The live gauge still gets its beat from
 * `liveEventFor`: the agent does start working again.
 */
export function isTaskNotificationPrompt(prompt: string | undefined): boolean {
  return prompt !== undefined && prompt.trimStart().startsWith("<task-notification>");
}

/**
 * A `!` shell command is recorded as a prompt wrapped in `<bash-input>`, and
 * the model doesn't run for it. The history importer declines the same lines.
 * Whether Claude Code fires `UserPromptSubmit` for one at all isn't
 * documented, so this guard costs nothing if it never does.
 */
export function isBashModePrompt(prompt: string | undefined): boolean {
  return prompt !== undefined && prompt.trimStart().startsWith("<bash-input>");
}

function mapUserPromptSubmit(input: ClaudeHookInput): MappedAscendaEvent[] {
  const prompt = getString(input, ["prompt", "userPrompt", "message"]) ?? getNestedString(input, [["payload", "prompt"], ["payload", "message"]]);
  if (isTaskNotificationPrompt(prompt) || isBashModePrompt(prompt)) return [];
  const autonomy = autonomyModeMetadata(input);
  const events: MappedAscendaEvent[] = [{ eventType: "ai_prompt_submitted", severity: "low", metadata: { promptClass: "unknown", ...promptSizeMetadata(prompt), ...autonomy } }];
  if (looksLikeCorrection(prompt)) {
    events.push({ eventType: "ai_correction_prompt", severity: "medium", metadata: { reason: "repeated_reprompting", trigger: "inferred", ...autonomy } });
  }
  return events;
}

function mapPreToolUse(input: ClaudeHookInput): MappedAscendaEvent[] {
  return [{ eventType: "ai_tool_call_started", severity: "low", metadata: { toolName: sanitiseToolName(getToolName(input)) } }];
}

/**
 * The agent stopped and is waiting on the person. `Notification` is how Claude
 * Code says so — it is the *other* interruption, distinct from `AskUserQuestion`
 * (which already rides `ai_tool_call_started` with a `toolName`) and it must be
 * counted separately rather than folded in.
 *
 * **This hook does not mean "a question was asked", and nothing here may imply
 * it does.** It fires on more than permission prompts, so `interruptionKind`
 * splits what we can actually tell apart and reports `other` for everything
 * else. `other` is deliberately not a wastebasket to be ignored: until the
 * observed split is known, its share is the measurement, and a reader who
 * cannot see it would be free to assume the whole count is permission prompts.
 *
 * Classification is on SHAPE, never content. See `notificationKind` — the
 * message is read to pick one of three constant labels and is then discarded.
 * It is never a metadata value, because the moment it were, this event would be
 * content-derived and would belong under `semantic_work_signals` rather than
 * the `ide_telemetry` scope it rides. `interruptionCollectorGuard.test.mjs`
 * enforces that at source rather than leaving it to review.
 */
function mapNotification(input: ClaudeHookInput): MappedAscendaEvent[] {
  return [{
    eventType: "supervision_interruption",
    // Low, always. Being asked is overhead to be counted, not a failure to be
    // flagged, and a severity that climbed would make this the input to a score.
    severity: "low",
    metadata: { interruptionKind: notificationKind(getString(input, ["message"]), getString(input, ["notification_type", "notificationType"])) }
  }];
}

/**
 * The permission prompt appearing (`PermissionRequest`), or the auto-mode
 * classifier refusing a call (`PermissionDenied`, which Claude Code fires in
 * auto mode only).
 *
 * `PermissionRequest` fires before the person answers, and no hook reports the
 * answer, so there is deliberately no event for a decision: nothing here says
 * the request was granted or refused. Each carries the tool's name and the
 * posture in force and nothing else. `tool_input` is the command or the file
 * being asked about, and the denial's `reason` is the classifier's own prose;
 * neither is read, and `interruptionContentGuard.test.mjs` keeps it so.
 */
function mapPermission(eventType: "permission_requested" | "permission_denied", input: ClaudeHookInput): MappedAscendaEvent[] {
  return [{
    eventType,
    severity: "low",
    metadata: { toolName: sanitiseToolName(getToolName(input)), ...autonomyModeMetadata(input) }
  }];
}

/**
 * One of four constant labels. The typed `notification_type` leads when the
 * payload has one: `permission_prompt` is a permission request,
 * `elicitation_dialog` is the agent asking the person a question,
 * `idle_prompt` stays itself and any other type is `other`. Without the field
 * (an older Claude Code) the notification's own wording picks among the first
 * three. Returns a label, never any part of the input.
 *
 * Any typed value we don't list is `other`, without a second guess from the
 * wording, so this agrees with the live path (`notificationLiveEvent`) on
 * every payload.
 *
 * Builds that send no type fall back to matching the wording. That is
 * brittle, since Claude Code can reword these at any release, and a reworded
 * permission prompt silently becomes `other`. The failure is visible (the
 * `other` share moves) rather than silent (a permission prompt counted as an
 * idle one), which is the right way round for a measurement whose purpose is
 * to establish a distribution.
 */
export function notificationKind(message: string | undefined, notificationType?: string): "permission_request" | "input_request" | "idle_prompt" | "other" {
  if (notificationType !== undefined) {
    if (notificationType === "permission_prompt") return "permission_request";
    if (notificationType === "elicitation_dialog") return "input_request";
    if (notificationType === "idle_prompt") return "idle_prompt";
    return "other";
  }
  const text = message?.toLowerCase() ?? "";
  if (text.includes("permission")) return "permission_request";
  if (text.includes("waiting for your input")) return "idle_prompt";
  return "other";
}

function mapPostToolUse(hookName: ClaudeHookEventName, input: ClaudeHookInput): MappedAscendaEvent[] {
  const toolName = getToolName(input);
  const safeToolName = sanitiseToolName(toolName);
  // The outcome is carried by *which hook fired*, not by the payload: there
  // is no exit code anywhere in a PostToolUse payload, and a failed call is
  // routed to PostToolUseFailure instead. inferOutcome read fields Claude
  // never sends, so every outcome was "unknown" — which silently disabled
  // compile_error, ai_tool_call_failed, and every outcome:"success" marker
  // the backend's verification/commit boundaries key on.
  const outcome = outcomeForHook(hookName, input);
  // `duration_ms` is the real, top-level field (captured 27 Jul); the
  // camelCase and nested forms remain as harmless fallbacks.
  const durationMs = getNumber(input, ["duration_ms", "durationMs", "elapsedMs"]) ?? getNestedNumber(input, [["tool_response", "durationMs"], ["result", "durationMs"]]);
  const command = getString(input, ["command"]) ?? getNestedString(input, [["tool_input", "command"], ["input", "command"], ["parameters", "command"]]);
  const commandClass = classifyCommand(command);
  // Only a git action that actually succeeded is a boundary or a reversion —
  // a failed push moved nothing, a failed reset undid nothing, and an
  // interrupted push proved nothing either way.
  const gitAction = outcome === "success" ? classifyGitAction(command) : undefined;
  // A failed `gh pr merge` did not complete anything, so — like gitAction — a
  // milestone is only read off a command that actually succeeded.
  const milestoneKind = outcome === "success" ? (classifyWorkMilestone(command) ?? classifyMcpWorkMilestone(toolName)) : undefined;
  // Same gate: a review that failed or was interrupted decided nothing.
  const review = outcome === "success" ? classifyReviewCommand(command) : {};
  // Unlike gitAction/milestoneKind, the posture is NOT gated on success. A
  // call that failed or was interrupted still happened under a supervision
  // posture, and an interrupt is in fact the most interesting posture datum
  // there is — it is a person stepping in. Gating it would erase exactly the
  // moments the signal exists to see.
  const autonomy = autonomyModeMetadata(input);

  if (outcome === "cancelled") {
    // Stopped work is not wrong work: an interrupted test run is not a
    // compile_error (it proved nothing either way), and severity stays low —
    // the user pressing escape is routine, not risk.
    return [{ eventType: "ai_tool_call_failed", severity: "low", metadata: { toolName: safeToolName, commandClass, outcome, durationBucket: bucketDurationMs(durationMs), reason: "manual_interrupt", ...autonomy } }];
  }

  if (outcome === "failure") {
    if (toolName?.toLowerCase() === "bash" && isVerificationCommand(commandClass)) {
      return [{ eventType: "compile_error", severity: "medium", metadata: { toolName: safeToolName, commandClass, outcome, durationBucket: bucketDurationMs(durationMs), reason: "test_failure", ...autonomy } }];
    }
    return [{ eventType: "ai_tool_call_failed", severity: "medium", metadata: { toolName: safeToolName, commandClass, outcome, durationBucket: bucketDurationMs(durationMs), reason: "tool_failure", ...autonomy } }];
  }

  if (isWriteTool(toolName)) {
    const linesChanged = computeLinesChanged(toolName, input);
    // Whether the human had already changed this file by hand since the agent
    // last wrote it. Every other fact on this event counts what the agent
    // produced; this is the only live one that says a person had to correct
    // it. It rides the existing creation event rather than minting a type —
    // the same reasoning that keeps gitAction and milestoneKind off event
    // types of their own: a correction is a fact about the write that just
    // happened, not a different kind of thing happening.
    const userModified = getNested(input, ["tool_response", "userModified"]);
    return [{
      eventType: toolName?.toLowerCase() === "write" ? "ai_file_write" : "ai_file_edit",
      severity: "low",
      metadata: {
        toolName: safeToolName,
        outcome,
        durationBucket: bucketDurationMs(durationMs),
        ...autonomy,
        // `false` is kept, not suppressed: without the negatives there is a
        // numerator and no denominator, and no correction *rate* can be
        // computed. Absence still means the payload said nothing — a
        // non-boolean value is treated as saying nothing rather than guessed
        // at, so payload drift degrades to "not collected".
        ...(typeof userModified === "boolean" ? { userModified } : {}),
        // The boundary C2/the macOS work-self-report card triggers on: at
        // "200+" this is the "substantial accepted change" moment. No
        // second event type exists for this — the bucket on the existing
        // creation event *is* the boundary, deliberately, since the write
        // already happened; there is nothing else to mark.
        ...(linesChanged !== undefined ? { linesChangedBucket: bucketLinesChanged(linesChanged) } : {})
      }
    }];
  }

  // Left running in the background: launched, with no result yet. The finish
  // sends one (see `mapFinishedTask`). No duration either, since the hook only
  // timed the launch.
  if (backgroundTaskId(input)) {
    return [{ eventType: "ai_tool_call_completed", severity: "low", metadata: { toolName: safeToolName, commandClass, outcome, ...autonomy } }];
  }

  if (toolName?.toLowerCase() === "bash" && isVerificationCommand(commandClass)) {
    return [{ eventType: "editor_verification_activity", severity: "low", metadata: { toolName: safeToolName, commandClass, outcome, durationBucket: bucketDurationMs(durationMs), activity: "ai_test_or_build_run", ...autonomy } }];
  }

  return [{
    eventType: "ai_tool_call_completed",
    severity: "low",
    metadata: {
      toolName: safeToolName,
      commandClass,
      outcome,
      durationBucket: bucketDurationMs(durationMs),
      ...autonomy,
      // The boundary and rework signal both ride this existing event rather
      // than minting a type: the backend already reads `gitAction` off any
      // event, and a commit is not a different *kind* of thing happening, it
      // is a fact about the tool call that just happened.
      ...(gitAction !== undefined ? { gitAction } : {}),
      ...(isReworkGitAction(gitAction) ? { activity: "rework_reversion" } : {}),
      // Same reasoning as `gitAction` above, one grain coarser: a milestone is
      // a fact about the tool call that just happened, not a different kind of
      // event. It rides here so the record carries the work's own rhythm —
      // ticket closed, PR merged — beside the keystroke boundaries (H1).
      ...(milestoneKind !== undefined ? { milestoneKind } : {}),
      ...review
    }
  }];
}

/**
 * A background command finished. A test, lint or build reports its result
 * here, as the same event it would have sent in the foreground; one that was
 * stopped proved nothing and reports none.
 *
 * `background_task_ended` goes last. The CLI stops at the first send that
 * isn't accepted, so an ingest that doesn't know the type can't cost the
 * result ahead of it. It carries the git action or milestone too, which the
 * launch couldn't claim.
 */
function mapFinishedTask(task: FinishedTask, input: ClaudeHookInput): MappedAscendaEvent[] {
  const { outcome, commandClass, kind, runMs, waitMs } = task;
  const common = { toolName: sanitiseToolName(task.toolName), commandClass, outcome, ...autonomyModeMetadata(input) };
  const durationBucket = bucketDurationMs(runMs);
  const events: MappedAscendaEvent[] = [];
  if (task.toolName?.toLowerCase() === "bash" && isVerificationCommand(commandClass)) {
    if (outcome === "success") events.push({ eventType: "editor_verification_activity", severity: "low", metadata: { ...common, durationBucket, activity: "ai_test_or_build_run" } });
    if (outcome === "failure") events.push({ eventType: "compile_error", severity: "medium", metadata: { ...common, durationBucket, reason: "test_failure" } });
  }
  events.push({
    eventType: "background_task_ended",
    severity: "low",
    metadata: {
      ...common,
      backgroundKind: kind,
      runMs,
      ...(waitMs !== undefined ? { waitMs } : {}),
      ...(outcome === "success" && task.gitAction ? { gitAction: task.gitAction } : {}),
      ...(outcome === "success" && task.milestoneKind ? { milestoneKind: task.milestoneKind } : {}),
      ...(outcome === "success" ? task.review : {})
    }
  });
  return events;
}

function mapPreCompact(input: ClaudeHookInput): MappedAscendaEvent[] {
  const trigger = getString(input, ["trigger", "reason", "compactType", "type"]) ?? getNestedString(input, [["payload", "trigger"], ["payload", "reason"]]);
  const isManual = trigger?.toLowerCase().includes("manual") ?? false;
  return [{ eventType: isManual ? "context_compression_manual" : "context_compression_auto", severity: isManual ? "medium" : "high", metadata: { trigger: isManual ? "manual" : "auto", reason: "context_limit" } }];
}

function mapStop(input: ClaudeHookInput): MappedAscendaEvent[] {
  const durationMs = getNumber(input, ["durationMs", "duration_ms", "elapsedMs"]) ?? getNestedNumber(input, [["session", "durationMs"], ["payload", "durationMs"]]);
  const durationBucket = bucketDurationMs(durationMs);
  const autonomy = autonomyModeMetadata(input);
  const events: MappedAscendaEvent[] = [];
  if (durationBucket === "30-60m" || durationBucket === "60m+") {
    // The posture matters most here of anywhere: a 90-minute loop under
    // `default` is 90 minutes of a person approving every step, and the same
    // 90 minutes under `bypass_permissions` is a person who walked away. The
    // event has never been able to tell those apart.
    events.push({ eventType: "agent_loop_long", severity: durationBucket === "60m+" ? "high" : "medium", metadata: { durationBucket, reason: "long_session", trigger: "inferred", ...autonomy } });
  }
  // Every turn ends here, long or short, and this is the only hook that marks
  // it. The last PostToolUse is not a stand-in: the agent writes its closing
  // message after its final tool call, so a person's turn measured from there
  // would count the agent's compose time as theirs.
  //
  // Nothing from the payload rides along beyond what the long-loop event
  // already reads. `last_assistant_message` and `transcript_path` are content
  // and are never touched.
  //
  // Pushed last on purpose. The CLI stops at the first send that isn't
  // accepted, so an ingest that doesn't know this type yet can't cost the
  // long-loop signal ahead of it.
  //
  // `backgroundTasks` rides along when Claude Code lists them: a turn that
  // ends with a shell or subagent still running hasn't finished the work.
  const backgroundTasks = countBackgroundTasks(input);
  events.push({ eventType: "ai_turn_completed", severity: "low", metadata: { ...(durationBucket ? { durationBucket } : {}), ...autonomy, ...(backgroundTasks !== undefined ? { backgroundTasks } : {}) } });
  return events;
}

/**
 * StopFailure fires in place of Stop when an API error ends the turn: a usage
 * limit, an overloaded server, a failed request. Without an event here the
 * turn has a start and no end, and reads as still running for as long as
 * nobody looks.
 *
 * Two fields, both decided on the machine. `errorKind` comes from the
 * payload's `error` field, never the message. `resumesAt` is a number only,
 * set for a usage limit Claude Code will carry on from by itself; the text it
 * was read from stays in this process, as does the last assistant message.
 */
function mapStopFailure(input: ClaudeHookInput): MappedAscendaEvent[] {
  const errorKind = stopFailureKind(input);
  const resumesAt = errorKind === "rate_limit" ? usageLimitResumesAt(input) : undefined;
  return [{
    eventType: "ai_turn_halted",
    severity: "low",
    metadata: { errorKind, ...(resumesAt !== undefined ? { resumesAt } : {}) }
  }];
}

/**
 * The supervision posture as a metadata fragment, ready to spread.
 *
 * Two states are deliberately different:
 *
 * - **The payload carries no posture at all** → `{}`, so the key is absent.
 *   `SessionStart` is genuinely like this (Claude never sends
 *   `permission_mode` there), as is any future collector without the concept.
 *   Emitting `"unknown"` for these would drown the signal that matters.
 * - **The payload carries a posture we do not recognise** → `{ autonomyMode:
 *   "unknown" }`, sent, never dropped. Anthropic's six documented values may
 *   grow, and a new mode showing up as a rising `unknown` count is how we find
 *   out; a dropped field would look exactly like nothing having changed.
 */
function autonomyModeMetadata(input: ClaudeHookInput): { autonomyMode?: AutonomyMode } {
  const raw = readPermissionMode(input);
  return raw === undefined ? {} : { autonomyMode: classifyAutonomyMode(raw) };
}

/**
 * The raw posture value, at whatever spelling and nesting it arrives in, or
 * `undefined` when the payload has none.
 *
 * Returns `unknown` (the type) rather than `string | undefined` on purpose: a
 * present-but-wrong-typed value must reach the classifier so it becomes
 * `"unknown"`, and using `getString` here would have collapsed it back into
 * absence — the one distinction this pair exists to preserve.
 */
function readPermissionMode(input: ClaudeHookInput): unknown {
  const candidates: unknown[] = [
    input["permission_mode"],
    input["permissionMode"],
    getNested(input, ["payload", "permission_mode"])
  ];
  for (const value of candidates) {
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

/**
 * Claude Code's `permission_mode` onto `AutonomyMode`. **Total by contract** —
 * every input, including a number, an object, or a mode Anthropic ships next
 * month, produces a value. Exported so the totality is testable directly
 * rather than only through a hook payload.
 *
 * **A 1:1 mirror of upstream, snake-cased, and that is the entire mapping.**
 * The six documented values (checked against Claude Code's hooks reference, 28
 * Aug 2026) are `default`, `plan`, `acceptEdits`, `auto`, `dontAsk` and
 * `bypassPermissions`, and each gets its own token. Note that `default` is the
 * mode the UI labels *Manual*: it never arrives as `"manual"`, and a mapping
 * written from the UI's vocabulary would have missed the single most common
 * posture entirely. Keeping it as `default` is safe precisely because the
 * fallback below is `unknown` — a `default` on the wire is always a posture
 * Anthropic reported, never one this function invented.
 *
 * **`auto` and `dontAsk` are two tokens, not one.** They previously both
 * coarsened to a `delegated` rung, on the reasoning that they differ in how
 * the user got there rather than in how much the agent may do without asking.
 * That reasoning may well be right — but it is a *reader's* judgement, and
 * coarsening it here is not injective. The corpus is append-only, so a
 * collapsed pair can never be separated again; a separated pair can be pooled
 * by any query, any time. `autonomyBand` in `@ascenda-one/tool-kit` is where
 * that judgement now lives, applied to the stored token at read time.
 *
 * Matching is case-insensitive and trimmed — cheap insurance against a
 * spelling drift that would otherwise turn a known mode into `unknown` and
 * quietly corrupt a trend line.
 */
export function classifyAutonomyMode(raw: unknown): AutonomyMode {
  if (typeof raw !== "string") return "unknown";
  return AUTONOMY_BY_PERMISSION_MODE[raw.trim().toLowerCase()] ?? "unknown";
}

const AUTONOMY_BY_PERMISSION_MODE: Record<string, AutonomyMode> = {
  default: "default",
  plan: "plan",
  acceptedits: "accept_edits",
  auto: "auto",
  dontask: "dont_ask",
  bypasspermissions: "bypass_permissions"
};

/**
 * The model identifier from a `SessionStart` payload, or `undefined` when the
 * hook did not carry one — which the docs say is a normal, expected state
 * (omitted after `/clear` and on conversation recovery), not an error.
 *
 * Probes both a bare string and the object forms, because the payload shape
 * here has not been captured from a live run the way the PostToolUse shapes
 * were; the same defensive posture as every other reader in this file.
 */
function readModelIdentifier(input: ClaudeHookInput): string | undefined {
  return getString(input, ["model", "model_id", "modelId"])
    ?? getNestedString(input, [["model", "id"], ["model", "display_name"], ["model", "name"], ["payload", "model"]]);
}

/**
 * Re-exported, not defined here. The classifier moved to tool-kit the moment a
 * second pipeline needed it: the retrospective importer classifies the
 * `primaryModel` it folds out of old transcripts, and its rows land in the
 * same column as these. See `packages/tool-kit/src/modelClassifier.ts` for why
 * one implementation is the point — including why it reads vendor and tier as
 * two separate steps, so an unmapped tier degrades to `<vendor>:unknown`
 * rather than losing the vendor as well. The name stays exported from this
 * module so the hook's own tests and callers are unaffected by where it lives.
 */
export { classifyModelClass };

export function getToolName(input: ClaudeHookInput): string | undefined {
  return getString(input, ["toolName", "tool_name", "name"]) ?? getNestedString(input, [["tool", "name"], ["tool_use", "name"], ["payload", "toolName"]]);
}

/**
 * Reads `old_string`/`new_string`/`content`/`edits` from `tool_input` — the
 * same fields the model just wrote — purely to count lines, then discards
 * them. Nothing here is transmitted; only the bucketed count downstream
 * ever reaches an event. Returns undefined when the shape doesn't match
 * (missing fields, wrong types), so a version drift in the hook payload
 * degrades to "not collected" rather than a wrong count.
 */
function computeLinesChanged(toolName: string | undefined, input: ClaudeHookInput): number | undefined {
  // The result's own diff is the better evidence: it counts what actually
  // changed, which the input cannot say for an overwriting Write or a
  // `replace_all` Edit. It is the same count the history importer makes.
  const patched = linesFromStructuredPatch(getNested(input, ["tool_response", "structuredPatch"]));
  if (patched !== undefined) return patched;

  const toolInput = getNested(input, ["tool_input"]) ?? getNested(input, ["input"]) ?? getNested(input, ["parameters"]);
  if (!toolInput || typeof toolInput !== "object") return undefined;
  const record = toolInput as Record<string, unknown>;

  switch (toolName?.toLowerCase()) {
    case "write": {
      const content = record["content"];
      return typeof content === "string" ? countLines(content) : undefined;
    }
    case "edit": {
      const oldStr = record["old_string"];
      const newStr = record["new_string"];
      if (typeof oldStr !== "string" || typeof newStr !== "string") return undefined;
      return Math.max(countLines(oldStr), countLines(newStr));
    }
    case "multiedit": {
      const edits = record["edits"];
      if (!Array.isArray(edits)) return undefined;
      let total = 0;
      let sawOne = false;
      for (const edit of edits) {
        if (!edit || typeof edit !== "object") continue;
        const oldStr = (edit as Record<string, unknown>)["old_string"];
        const newStr = (edit as Record<string, unknown>)["new_string"];
        if (typeof oldStr !== "string" || typeof newStr !== "string") continue;
        sawOne = true;
        total += Math.max(countLines(oldStr), countLines(newStr));
      }
      return sawOne ? total : undefined;
    }
    case "notebookedit": {
      if (record["edit_mode"] === "delete") return undefined;
      const source = record["new_source"];
      return typeof source === "string" ? countLines(source) : undefined;
    }
    default:
      return undefined;
  }
}

/**
 * Added plus removed lines across a `structuredPatch`'s hunks, or undefined
 * when there is no patch to read. An empty patch is also undefined: a newly
 * created file reports one, and the input estimate is right for that case.
 */
function linesFromStructuredPatch(patch: unknown): number | undefined {
  if (!Array.isArray(patch) || patch.length === 0) return undefined;
  let count = 0;
  for (const hunk of patch) {
    const lines = hunk && typeof hunk === "object" ? (hunk as Record<string, unknown>)["lines"] : undefined;
    if (!Array.isArray(lines)) continue;
    for (const line of lines) {
      if (typeof line === "string" && (line.startsWith("+") || line.startsWith("-"))) count += 1;
    }
  }
  return count;
}

function countLines(text: string): number {
  return text.length === 0 ? 0 : text.split("\n").length;
}

function isWriteTool(toolName: string | undefined): boolean {
  const value = toolName?.toLowerCase();
  return value === "write" || value === "edit" || value === "multiedit" || value === "notebookedit";
}

function sanitiseToolName(toolName: string | undefined): string {
  if (!toolName) return "unknown";
  return toolName.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40) || "unknown";
}
