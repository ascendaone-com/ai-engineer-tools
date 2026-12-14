import { runCallCapture } from "@ascenda-one/tool-kit";
import type { CaptureOutcome } from "@ascenda-one/tool-kit";
import type { CodexHookEventName, CodexHookInput } from "./types.js";

/**
 * Codex's side of per-call file capture (tool-kit `callCapture.ts`).
 *
 * Codex fires `PreToolUse` and `PostToolUse` around each tool call with `cwd`,
 * `tool_name`, `tool_use_id` and `session_id`, so it gets the same call and
 * between records Claude Code does. `apply_patch` names its files inside the
 * patch text, not in a field, and is not parsed: its writes are seen through
 * the snapshot of `cwd`'s repository, where Codex's patches land. A patch to a
 * file in another repository reads as written outside the calls, at that
 * repository's next snapshot.
 *
 * Local only and off by default. Nothing it computes is put on any event.
 */
export function captureForCodexHook(hookName: CodexHookEventName, input: CodexHookInput): Promise<CaptureOutcome> | undefined {
  if (hookName !== "PreToolUse" && hookName !== "PostToolUse") return undefined;
  const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
  return runCallCapture({
    hook: hookName,
    agent: "codex",
    cwd: str(input.cwd),
    toolName: str(input.tool_name),
    session: str(input.session_id),
    callId: str(input.tool_use_id)
  });
}
