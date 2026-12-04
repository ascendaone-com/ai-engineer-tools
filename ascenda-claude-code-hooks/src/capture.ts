import { runCallCapture, runCaptureCommand as runShared } from "@ascenda-one/tool-kit";
import type { CaptureOutcome } from "@ascenda-one/tool-kit";
import type { ClaudeHookEventName, ClaudeHookInput } from "./types.js";

/**
 * Claude Code's side of per-call file capture (tool-kit `callCapture.ts`).
 *
 * The hook payload names everything the capture needs: `cwd`, `tool_name`,
 * `tool_use_id`, `session_id`, and for the edit-shaped tools the file in
 * `tool_input.file_path` (`notebook_path` for NotebookEdit), which may sit in
 * a different repository from `cwd`.
 *
 * Local only and off by default. Nothing it computes is put on any event.
 */
export function captureForHook(hookName: ClaudeHookEventName, input: ClaudeHookInput): Promise<CaptureOutcome> {
  const record = input as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
  const toolInput = (record.tool_input && typeof record.tool_input === "object" ? record.tool_input : {}) as Record<string, unknown>;
  return runCallCapture({
    hook: hookName,
    agent: "claude_code",
    cwd: str(record.cwd),
    toolName: str(record.tool_name),
    filePath: str(toolInput.file_path) ?? str(toolInput.notebook_path),
    session: str(record.session_id),
    callId: str(record.tool_use_id)
  });
}

export function runCaptureCommand(argv: string[], write?: (text: string) => void): Promise<number> {
  return runShared(argv, "ascenda-claude-hook", write);
}
