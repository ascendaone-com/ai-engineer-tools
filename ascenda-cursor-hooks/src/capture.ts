import { runCallCapture } from "@ascenda-one/tool-kit";
import type { CaptureOutcome } from "@ascenda-one/tool-kit";
import type { CursorHookEventName, CursorHookInput } from "./types.js";

/**
 * Cursor's side of per-call file capture (tool-kit `callCapture.ts`).
 *
 * The adapter registers `preToolUse`, `postToolUse` and `postToolUseFailure`,
 * which Cursor fires around every agent tool call, edits and shell commands
 * alike, so Cursor gets the same call and between records Claude Code does.
 * The specialised shell and file-edit hooks are not registered and not used:
 * they would snapshot the same calls twice, and `afterFileEdit` has no
 * "before" partner.
 *
 * Where the call ran: the tool's own `working_directory` or `cwd` when its
 * input names one, else the payload's `cwd`, else the first workspace root.
 * The file an edit names (`file_path`, `path` or `target_file`) is snapshotted
 * too when it sits in another repository.
 *
 * Local only and off by default. Nothing it computes is put on any event.
 */
const HOOKS: Partial<Record<CursorHookEventName, "PreToolUse" | "PostToolUse" | "PostToolUseFailure">> = {
  preToolUse: "PreToolUse",
  postToolUse: "PostToolUse",
  postToolUseFailure: "PostToolUseFailure"
};

export function captureForCursorHook(hookName: CursorHookEventName, input: CursorHookInput): Promise<CaptureOutcome> | undefined {
  const hook = HOOKS[hookName];
  if (!hook) return undefined;
  const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
  const toolInput = (input.tool_input && typeof input.tool_input === "object" ? input.tool_input : {}) as Record<string, unknown>;
  const roots = Array.isArray(input.workspace_roots) ? input.workspace_roots : [];
  return runCallCapture({
    hook,
    agent: "cursor",
    cwd: str(toolInput.working_directory) ?? str(toolInput.cwd) ?? str(input.cwd) ?? str(roots[0]),
    toolName: str(input.tool_name),
    filePath: str(toolInput.file_path) ?? str(toolInput.path) ?? str(toolInput.target_file),
    session: str(input.conversation_id) ?? str(input.session_id),
    callId: str(input.tool_use_id) ?? str(input.generation_id)
  });
}
