import path from "node:path";
import { fileURLToPath } from "node:url";
import { captureOffTheWire } from "../../scripts/test-support/hookCaptureWire.mjs";

// Cursor's preToolUse and postToolUse cover every agent tool, edits included.
// The working directory comes from the workspace root here, as it does when
// a tool's input names none.
captureOffTheWire({
  cli: path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "dist", "cli.js"),
  binary: "ascenda-cursor-hook",
  toolType: "cli_agent",
  agent: "cursor",
  pre: "preToolUse",
  post: "postToolUse",
  payload: (repo, tool, callId, toolInput) => ({
    conversation_id: "conv-capture",
    generation_id: callId,
    workspace_roots: [repo],
    tool_name: tool,
    tool_input: toolInput,
    tool_output: "{}"
  })
});
