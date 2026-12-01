#!/usr/bin/env node
import { runCaptureCommand, consumeTurnDurationMs, deliverHookEvents, flushHookOutbox, OUTBOX_FLUSH_COMMAND, emitLiveSignal, isCliAgentManagementCommand, stampLastHook, recordTurnStart, readTurnPromptId, refreshCliAgentHooks, runCliAgentSetup, readSentModelId, recordSentModelId, clearSentModelId } from "@ascenda-one/tool-kit";
import { mapCursorEvent, sentModelId } from "./mapCursorEvent.js";
import { liveSignalFor } from "./liveSignal.js";
import { captureForCursorHook } from "./capture.js";
import { SETUP } from "./setup.js";
import { ASCENDA_TOOL_TYPE, CURSOR_HOST, CursorHookEventName, CursorHookInput } from "./types.js";

/**
 * Cursor agent hook entry point. Cursor treats exit code 2 as "deny the
 * action", so this adapter always exits 0 — telemetry must never block the
 * engineer's work. Problems go to stderr and the hook moves on.
 *
 * Two modes on one binary: hook events are the hot path, the lowercase
 * management commands (`setup`, `status`, `uninstall`) are what a person
 * types. Those run before stdin is read — they carry no payload, and
 * reading first would hang on a pipe nothing will ever write to.
 */
async function main(): Promise<void> {
  // A detached flusher started by an earlier hook, not a hook: no stdin, no
  // agent waiting. See backgroundDelivery.ts in tool-kit.
  if (process.argv[2] === OUTBOX_FLUSH_COMMAND) {
    await flushHookOutbox({ toolType: ASCENDA_TOOL_TYPE, host: CURSOR_HOST, source: "cli_agent" });
    return;
  }
  const command = process.argv[2];
  // Local per-call file capture: on, off, status, report. No stdin. One
  // switch for the whole machine, shared with the other agents' hooks.
  if (command === "capture") {
    managementExitCode = await runCaptureCommand(process.argv.slice(3), "ascenda-cursor-hook");
    return;
  }
  if (isCliAgentManagementCommand(command)) {
    managementExitCode = await runCliAgentSetup(process.argv.slice(2), SETUP);
    return;
  }

  const hookName = command as CursorHookEventName | undefined;
  if (!hookName) {
    console.error("Usage: ascenda-cursor-hook <cursorHookEventName> | capture | setup | status | uninstall");
    return;
  }

  const input = await readJsonFromStdin();
  // Per-call file capture: local, off by default, before anything that can
  // fail on pairing or the network. Nothing it computes goes on an event.
  // Never throws.
  await captureForCursorHook(hookName, input);
  // Cursor identifies a conversation by conversation_id on every hook;
  // session_id only appears on sessionStart.
  const sessionId = typeof input.conversation_id === "string" ? input.conversation_id
    : typeof input.session_id === "string" ? input.session_id
    : undefined;

  let turnDurationMs: number | undefined;
  // That this agent ran a hook at all, for `status` and `doctor`.
  stampLastHook(CURSOR_HOST, hookName);
  // At most once a day, brings this install's hook registration up to the
  // events this bundle handles. Local files only; see hookRefresh.ts.
  refreshCliAgentHooks(SETUP);
  // These agents give hooks no id for the prompt a turn answers, so the turn's
  // first hook mints one and the rest read it back. Read before the turn-end
  // hook consumes the state.
  const promptId = hookName === "beforeSubmitPrompt"
    ? recordTurnStart(CURSOR_HOST, sessionId)
    : readTurnPromptId(CURSOR_HOST, sessionId);
  if (hookName === "stop") turnDurationMs = consumeTurnDurationMs(CURSOR_HOST, sessionId);

  // Where the work happened, for the repository and branch keys.
  const workDir = Array.isArray(input.workspace_roots) && typeof input.workspace_roots[0] === "string" ? input.workspace_roots[0] : undefined;

  // The local live bus, before the cloud send. See `emitLive` below.
  await emitLive(hookName, input, sessionId);

  // The model rides on the first event and again only when it changes; the
  // last one sent for this session is kept in the state directory.
  const mapped = mapCursorEvent(hookName, input, turnDurationMs, readSentModelId(CURSOR_HOST, sessionId));
  const modelSent = sentModelId(mapped);
  if (modelSent) recordSentModelId(CURSOR_HOST, sessionId, modelSent);
  if (hookName === "sessionEnd") clearSentModelId(CURSOR_HOST, sessionId);

  await deliverHookEvents(mapped, {
    toolType: ASCENDA_TOOL_TYPE,
    host: CURSOR_HOST,
    setupCommand: `npx ${SETUP.packageName} setup`,
    source: "cli_agent",
    sessionId,
    promptId,
    cwd: workDir,
    forgeKeys: true
  });
}

/**
 * Whisper this hook's moment to the desktop app's live bus — the local Unix
 * socket the Ascenda Flow macOS app binds. Additive and best-effort: it is
 * the sole input to the waterline gauges, the Away Mode keep-awake
 * assertion, the settle bell and the screen saver's paired handoff, none of
 * which the cloud path can serve, and it is not itself telemetry — nothing
 * leaves the machine and nothing is stored.
 *
 * Placed before the cloud send and above anything that can fail on an
 * unpaired machine: a local display cue owes nothing to a backend pairing,
 * and gating it on one would leave the gauges dark for exactly the people
 * still setting Ascenda up. {@link emitLiveSignal} abandons a write after
 * 50ms and swallows every error, so this cannot stall or break the send;
 * the try/catch is belt-and-braces so a future change here can't take a
 * user's turn down with it.
 */
async function emitLive(hookName: CursorHookEventName, input: CursorHookInput, sessionId: string | undefined): Promise<void> {
  const body = liveSignalFor(hookName, input);
  if (!body) return;
  try {
    await emitLiveSignal({
      // This host's own name, not the shared `cli_agent` tool type the cloud
      // path files these events under. The app keys one decaying envelope per
      // `tool/session` pair, so reporting a value shared with the other CLI
      // adapters would fuse three different agents into one stream and make
      // the concurrency gauge under-count. `ASCENDA_TOOL_TYPE` is deliberately
      // *not* honoured here for the same reason: it is the cloud tool type,
      // and on this adapter that value is the shared one.
      //
      // Note this is `cursor`, distinct from the Cursor *extension*'s
      // `cursor_mcp`. Someone running both is counted twice; see
      // `liveSignalFor` for why that was accepted.
      tool: CURSOR_HOST,
      // Concurrent sessions must count as separate streams for the X gauge.
      // Without a session id every window collapses into one, so fall back to
      // this process's parent — still per-session in practice, since the hook
      // is spawned from the session process.
      session: sessionId ?? `ppid-${process.ppid}`,
      // No `pid`. These hooks run under a Cursor window or its agent worker,
      // and either can host several chats at once.
      ...body
    });
  } catch {
    // A cosmetic gauge is never worth a word in the user's transcript.
  }
}

/** Only the management commands set this. Hook invocations always exit 0. */
let managementExitCode: number | undefined;

async function readJsonFromStdin(): Promise<CursorHookInput> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as CursorHookInput;
  } catch {
    return {};
  }
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
  })
  .finally(() => process.exit(managementExitCode ?? 0));
