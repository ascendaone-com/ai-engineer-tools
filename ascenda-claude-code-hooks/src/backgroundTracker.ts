import * as fs from "fs";
import * as path from "path";
import { ascendaHome, backgroundTaskId, classifyBackgroundKind, classifyCommand, classifyGitAction, classifyReviewCommand, classifyWorkMilestone } from "@ascenda-one/tool-kit";
import type { ReviewFacts } from "@ascenda-one/tool-kit";
import type { BackgroundKind, CommandClass, CommandOutcome, GitAction, WorkMilestoneKind } from "@ascenda-one/tool-contract";
import { getToolName, isTaskNotificationPrompt, readSubagentId } from "./mapClaudeEvent.js";
import { getNestedString, getString } from "./safeExtract.js";
import { countBackgroundTasks } from "./stopPayload.js";
import type { ClaudeHookEventName, ClaudeHookInput } from "./types.js";

/**
 * Commands left running in the background, followed from launch to finish.
 *
 * The launch is a PostToolUse whose response carries a task id. The finish
 * comes back as a `<task-notification>` prompt with the same id and a status,
 * and fires `UserPromptSubmit`. Each hook is its own process, so open tasks
 * live in a small file per session.
 *
 * Two lengths come out. `runMs` is launch to finish. `waitMs` is the part of
 * it the session spent idle: from each Stop with the task still running to
 * the next prompt. Two tasks running at once each count the same idle time.
 *
 * A task that finishes while the agent is mid-turn is reported to the agent
 * without a hook, so nothing is sent for it. Nobody was waiting on it, but its
 * result isn't known either.
 *
 * The command is read once, at launch, to pick labels. Only the labels and
 * times are written. Of the notification, only the id and status are read.
 */

export type OpenTask = {
  startedAt: number;
  waitedMs: number;
  /** False until a Stop was seen with this task running. */
  waited: boolean;
  toolName?: string;
  kind: BackgroundKind;
  commandClass: CommandClass;
  gitAction?: GitAction;
  milestoneKind?: WorkMilestoneKind;
  /** Agent reviews are often long enough to be left in the background. */
  review?: ReviewFacts;
};

export type BackgroundState = { tasks: Record<string, OpenTask>; idleSince?: number };

/** A task whose finish this hook reported. */
export type FinishedTask = Omit<OpenTask, "startedAt" | "waitedMs" | "waited"> & {
  outcome: CommandOutcome;
  runMs: number;
  waitMs?: number;
};

/** A task open longer than this was abandoned, and is dropped. */
export const STALE_TASK_MS = 24 * 60 * 60 * 1000;

export const emptyBackgroundState = (): BackgroundState => ({ tasks: {} });

const OUTCOMES: Readonly<Record<string, CommandOutcome>> = { completed: "success", failed: "failure", stopped: "cancelled", killed: "cancelled" };

/**
 * The id and outcome in a task notification, or undefined when it doesn't
 * report an end (a Monitor's event has no status). Everything from the
 * summary on quotes the command or its output, so it's cut off first.
 */
export function readTaskEnd(prompt: string | undefined): { id: string; outcome: CommandOutcome } | undefined {
  if (prompt === undefined || !isTaskNotificationPrompt(prompt)) return undefined;
  const head = prompt.split("<summary>", 1)[0];
  const id = /<task-id>([A-Za-z0-9_-]{1,128})<\/task-id>/.exec(head)?.[1];
  const status = /<status>([a-z_]{1,32})<\/status>/.exec(head)?.[1];
  if (!id || !status || !Object.hasOwn(OUTCOMES, status)) return undefined;
  return { id, outcome: OUTCOMES[status] };
}

export function advanceBackground(previous: BackgroundState, hookName: ClaudeHookEventName, input: ClaudeHookInput, now: number): { state: BackgroundState; finished?: FinishedTask } {
  const tasks: Record<string, OpenTask> = {};
  for (const [id, task] of Object.entries(previous.tasks)) if (now - task.startedAt <= STALE_TASK_MS) tasks[id] = { ...task };
  const state: BackgroundState = { tasks, ...(previous.idleSince !== undefined ? { idleSince: previous.idleSince } : {}) };

  switch (hookName) {
    case "PostToolUse": {
      const id = backgroundTaskId(input);
      if (!id) break;
      const command = getNestedString(input, [["tool_input", "command"]]);
      const gitAction = classifyGitAction(command);
      const milestoneKind = classifyWorkMilestone(command);
      const review = classifyReviewCommand(command);
      tasks[id] = {
        startedAt: now,
        waitedMs: 0,
        waited: false,
        toolName: getToolName(input),
        kind: classifyBackgroundKind(command),
        commandClass: classifyCommand(command),
        ...(gitAction ? { gitAction } : {}),
        ...(milestoneKind ? { milestoneKind } : {}),
        ...(review.reviewAction ? { review } : {})
      };
      break;
    }
    case "Stop": {
      // An empty list says everything finished mid-turn.
      if (countBackgroundTasks(input) === 0) return { state: emptyBackgroundState() };
      state.idleSince = now;
      for (const task of Object.values(tasks)) task.waited = true;
      break;
    }
    case "UserPromptSubmit": {
      if (state.idleSince !== undefined) {
        for (const task of Object.values(tasks)) task.waitedMs += Math.max(0, now - state.idleSince);
        delete state.idleSince;
      }
      const end = readTaskEnd(getString(input, ["prompt", "userPrompt", "message"]));
      const task = end && Object.hasOwn(tasks, end.id) ? tasks[end.id] : undefined;
      if (!end || !task) break;
      delete tasks[end.id];
      const { startedAt, waitedMs, waited, ...labels } = task;
      return { state, finished: { ...labels, outcome: end.outcome, runMs: Math.max(0, now - startedAt), ...(waited ? { waitMs: waitedMs } : {}) } };
    }
    case "StopFailure":
      // Halted on an error or a usage limit: idle, but not on the task.
      delete state.idleSince;
      break;
    case "SessionEnd":
      return { state: emptyBackgroundState() };
    default:
      break;
  }
  return { state };
}

const stateDir = (): string => process.env.ASCENDA_STATE_DIR ?? path.join(ascendaHome(), "state");
const stateFile = (sessionId: string): string => path.join(stateDir(), `claude-background-${sessionId.replace(/[^a-zA-Z0-9._-]/g, "_")}.json`);

function readState(file: string): BackgroundState {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<BackgroundState>;
    return { tasks: parsed.tasks ?? {}, ...(typeof parsed.idleSince === "number" ? { idleSince: parsed.idleSince } : {}) };
  } catch {
    return emptyBackgroundState();
  }
}

const TRACKED: ReadonlySet<ClaudeHookEventName> = new Set<ClaudeHookEventName>(["PostToolUse", "Stop", "StopFailure", "UserPromptSubmit", "SessionEnd"]);

/**
 * The hook-side entry: read, advance, write. Never throws and does no network
 * I/O. A tool call that started nothing in the background touches no file. A
 * subagent's own tasks report to the subagent, so they aren't followed.
 */
export function trackBackground(hookName: ClaudeHookEventName, input: ClaudeHookInput, now: number = Date.now()): FinishedTask | undefined {
  const sessionId = getString(input, ["session_id", "sessionId"]);
  if (!sessionId || !TRACKED.has(hookName) || readSubagentId(input)) return undefined;
  if (hookName === "PostToolUse" && !backgroundTaskId(input)) return undefined;
  try {
    const file = stateFile(sessionId);
    const { state, finished } = advanceBackground(readState(file), hookName, input, now);
    if (Object.keys(state.tasks).length === 0) {
      fs.rmSync(file, { force: true });
    } else {
      fs.mkdirSync(stateDir(), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(state), { encoding: "utf8", mode: 0o600 });
    }
    return finished;
  } catch {
    return undefined;
  }
}
