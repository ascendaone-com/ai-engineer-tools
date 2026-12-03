import { getNestedString, getString } from "@ascenda-one/tool-kit";
import type { ClaudeHookInput } from "./types.js";
import { autoContinueEnabled, resumesAtFor } from "./usageLimitReset.js";
import { readQuota, resumesAtFromQuota } from "./quotaSnapshot.js";

/**
 * What a turn's end says beyond "it ended", read once here so the live bus
 * and the cloud event can't disagree about it.
 */

/**
 * Why a StopFailure stopped the turn (P-D64.1). Read from the payload's
 * `error` field alone, never the message: `rate_limit` is a usage limit and
 * anything else, missing included, is `error`.
 */
export function stopFailureKind(input: ClaudeHookInput): "rate_limit" | "error" {
  return getString(input, ["error"]) === "rate_limit" ? "rate_limit" : "error";
}

/**
 * The `resumesAt` for a rate-limited StopFailure, or undefined. Only when
 * `autoContinueAtUsageLimit` is on, because otherwise nothing happens at the
 * reset and there's nothing to wait for; and only for a reset within six
 * hours, which leaves weekly limits out. The time comes from the stored
 * status line quota when a window there is exhausted (quotaSnapshot.ts),
 * and from the message text otherwise. The text is read in memory; only the
 * number leaves.
 */
export function usageLimitResumesAt(input: ClaudeHookInput): number | undefined {
  const projectDir = process.env.CLAUDE_PROJECT_DIR ?? getString(input, ["cwd"]);
  if (!autoContinueEnabled({ projectDir })) return undefined;
  const now = new Date();
  // The reset Claude Code reported as a number, when the status line wrapper
  // is installed, beats reading it out of a sentence.
  const reported = resumesAtFromQuota(readQuota(), now);
  if (reported !== undefined) return reported;
  // error_details is a string on some builds and { type, message } on others.
  const texts = [
    getString(input, ["error_details"]),
    getNestedString(input, [["error_details", "message"]]),
    getString(input, ["last_assistant_message"])
  ];
  for (const text of texts) {
    const at = resumesAtFor(text, now);
    if (at !== undefined) return at;
  }
  return undefined;
}

/**
 * Background tasks still running as the turn stops: shells, subagents,
 * monitors. Claude Code lists them in the Stop payload's `background_tasks`,
 * and while any run the session isn't finished, whatever the stop says.
 *
 * Undefined when the payload has no array, so an older Claude Code sends no
 * count at all rather than a zero it never measured. An entry whose status
 * says it has already ended is not counted; every other entry is, including
 * one with no status, because the field's values aren't documented and
 * "running" is the only one seen.
 */
export function countBackgroundTasks(input: ClaudeHookInput): number | undefined {
  const tasks = input.background_tasks;
  if (!Array.isArray(tasks)) return undefined;
  return tasks.filter((task) => {
    const status = task && typeof task === "object" ? (task as Record<string, unknown>).status : undefined;
    return typeof status !== "string" || !ENDED_TASK_STATUSES.has(status);
  }).length;
}

const ENDED_TASK_STATUSES = new Set(["completed", "failed", "killed", "stopped", "cancelled"]);
