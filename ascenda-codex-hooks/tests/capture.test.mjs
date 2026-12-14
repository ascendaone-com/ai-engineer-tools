import path from "node:path";
import { fileURLToPath } from "node:url";
import { captureOffTheWire } from "../../scripts/test-support/hookCaptureWire.mjs";

// Codex fires PreToolUse and PostToolUse with cwd, tool_name, tool_use_id and
// session_id, so its capture is Claude Code's, recorded as `codex`.
captureOffTheWire({
  cli: path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "dist", "cli.js"),
  binary: "ascenda-codex-hook",
  toolType: "cli_agent",
  agent: "codex",
  pre: "PreToolUse",
  post: "PostToolUse",
  payload: (repo, tool, callId, toolInput) => ({
    session_id: "sess-capture",
    turn_id: "turn-1",
    cwd: repo,
    hook_event_name: "",
    tool_name: tool === "Shell" ? "Bash" : "apply_patch",
    tool_use_id: callId,
    tool_input: toolInput,
    tool_response: { exitCode: 0 }
  })
});
