#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import {
  AGENT_PROCESS,
  findAgentProcess,
  livePidFields,
  appendEventLog,
  bucketPromptSize,
  buildEventPayload,
  createPairingSession,
  defaultTokenFilePath,
  deriveWorkContext,
  recordWorkContext,
  recordForgeProjectAlias,
  emitLiveSignal,
  getPairingStatus,
  getString,
  pairingConfirmLines,
  getNestedString,
  markFailureNotified,
  persistEventWriteToken,
  readCollectorState,
  readHookSet,
  readViaPlugin,
  recordSendOutcome,
  describeEventLog,
  resolveEventLog,
  resolveEventLogPath,
  shouldAnnounceFailure,
  unresolvedToolInstallationId,
  outboxDrainEnabled,
  readOutboxSummary,
  OUTBOX_DRAIN_ENV_VAR,
  renderSetupDisclosure,
  runStudyJoin,
  runSquadronJoin,
  runStudyObjection
} from "@ascenda-one/tool-kit";
import { HOOK_DELIVERY_ENV_VAR, OUTBOX_FLUSH_COMMAND, hookDeliveryInline, hookRegistrationDoctorLines, installedBundleVersion, pendingReleaseNotice, runOutboxFlush, runsFromInstalledBundle, startBackgroundFlush, terminalStyle, tidyHomePath } from "@ascenda-one/tool-kit";
import { describePluginBundleOutcome, installPluginBundle, pluginBundlePaths } from "@ascenda-one/tool-kit";
import { clearSentEffortLevel, readSentEffortLevel, recordSentEffortLevel } from "@ascenda-one/tool-kit";
import { clearSentModelId, readSentModelId, recordSentModelId } from "@ascenda-one/tool-kit";
import type { CollectorState, DisclosureFamily, LiveBusEvent, TerminalStyle, WorkContext } from "@ascenda-one/tool-kit";
import { AscendaClient } from "./ascendaClient.js";
import { liveEventFor } from "./liveEvent.js";
import { trackWait } from "./waitTracker.js";
import { autoContinueEnabled, resumesAtFor } from "./usageLimitReset.js";
import { readQuota, resumesAtFromQuota } from "./quotaSnapshot.js";
import {
  MissingInstallationIdError,
  envOverride,
  loadConfigFromEnv,
  localOnlyInstall,
  resolveOutboxFilePath,
  resolveStateFilePath,
  resolveToolInstallationId
} from "./config.js";
import type { ResolvedInstallationId } from "./config.js";
import { isNewSessionStart, mapClaudeEvent, milestoneInviting, sentEffortLevel, sentModelId } from "./mapClaudeEvent.js";

/** The agent name the effort state file is keyed under in the state directory. */
const CLAUDE_EFFORT_STATE_AGENT = "claude";
import { credentialsFilePath, hookBinPath, readCredentials, selfCommand, writeCredentials } from "./paths.js";
import { ASCENDA_TOOL_TYPE, ClaudeHookEventName, claudeRuntime, ClaudeHookInput, IngestResult, MappedAscendaEvent, isClaudeHookEventName } from "./types.js";
import { stampLastHook } from "./hookHealth.js";
import { pendingPluginHookSetNotice } from "./pluginHookSet.js";
import { doctorRow, localSignalLines } from "./liveDoctor.js";

const INTENTION_INVITE =
  "Ascenda tip: if it's natural, you can ask what would make this session " +
  "count before diving in — one line is enough. Not a required step, " +
  "and skip it entirely if the user is already mid-task.";

/**
 * The milestone debrief (H1). The bookend to the intention invite: that one
 * asks what would make the session count, this one asks — at the moment a
 * piece of work actually ended — what it cost and what carries forward.
 *
 * Three deliberate restraints. It fires only on a *completion* (a merge, a
 * closed ticket), never on a handoff, so it lands where a person is already
 * pausing. It asks about the work, not the person — the same discipline the
 * shutdown ritual keeps. And it stays an invitation: only the model that can
 * see whether the user is already onto the next thing should decide whether
 * asking is welcome.
 */
const MILESTONE_DEBRIEF_INVITE =
  "Ascenda tip: that finished a piece of work. If the moment suits, it's " +
  "worth a short debrief — what moved, what's still unresolved, and what " +
  "you'd do differently next time. One or two lines. Skip it if they're " +
  "already onto the next thing.";

/**
 * The Phase-2 roadmap item, shipped: one command that pairs this machine as
 * its own claude_code installation. Every prior path was worse in practice —
 * "reuse the IDE extension's pairing" turned out to be impossible (the
 * extension keeps its token in the editor's private SecretStorage, never in
 * ~/.ascenda/tokens/), and the manual alternative was raw curl plus a
 * hand-written token file.
 *
 * Prints the link to confirm in a browser and the 6-digit code for Ascenda
 * Flow or me.ascendaflow.com/connect, waits, persists the
 * write token where every CLI tool reads it, and prints the one export line
 * the hooks and MCP server still need.
 */
async function runPair(): Promise<void> {
  const credentials = readCredentials();
  // The credentials file is consulted for the host too, in the same order the
  // hooks use. `setup --local` followed by `pair` used to pair against
  // production while the file still named the dev server, which is a pairing
  // the hooks cannot use.
  const apiBaseUrl = (process.env.ASCENDA_API_BASE_URL ?? credentials?.apiBaseUrl ?? "https://api.ascenda.one").replace(/\/$/, "");
  // `pair --tool-type <type>` lets anything CLI-shaped pair under its honest
  // identity; the server rejects unknown types, so no allow-list is
  // duplicated here. Every agent with a `setup` of its own should use that
  // instead — this flag is what is left for the ones that do not.
  const flagIndex = process.argv.indexOf("--tool-type");
  const requestedType = flagIndex !== -1 ? (process.argv[flagIndex + 1] ?? "").trim() : "";
  const toolType = requestedType || ASCENDA_TOOL_TYPE;
  // Reuse an already-exported id so re-pairing heals the existing identity
  // instead of minting a second one; mint only when none is configured.
  //
  // Naming a different type is not re-pairing, though — it is pairing a
  // second tool, and reusing the id there hands the new tool the old one's
  // identity. That happened: the Codex guide sent people here with
  // `--tool-type cli_agent`, and on a machine with Claude Code already
  // paired the export in their shell profile won, so Codex events were
  // filed under Claude Code. An explicit type therefore beats the reuse.
  //
  // The credentials file is the second source, and it is what makes a
  // `setup` that never paired attachable: that install already registered its
  // hooks under an id, so pairing has to claim the same one or the id in the
  // settings file stays unpaired for good.
  const existing = process.env.ASCENDA_TOOL_INSTALLATION_ID?.trim() || credentials?.toolInstallationId?.trim();
  const reusable = existing && existing.includes(":") && (!requestedType || existing.startsWith(`${requestedType}:`));
  const toolInstallationId = reusable ? existing : `${toolType}:${randomUUID()}`;

  // `setup` says this before it pairs, and until now `pair` said nothing —
  // which mattered more, not less, because the recommended install is the
  // Claude Code plugin and the plugin registers its hooks itself. Someone
  // taking the documented path reached a pairing code having been told
  // nothing about what those hooks would send.
  //
  // Printed before the request, not after it: a disclosure a person reads
  // only once a code is already on screen is a notice, and one that never
  // prints because the host was unreachable is nothing at all.
  //
  // Only the default type can claim Claude Code's families. `--tool-type` is
  // the door for anything CLI-shaped, and this process cannot know what that
  // something sends, so it discloses the shared set and no more.
  const isClaudeCode = toolType === ASCENDA_TOOL_TYPE;
  const { SENDS } = isClaudeCode ? await import("./setup.js") : { SENDS: [] as DisclosureFamily[] };
  await writeStdout(
    `\n${renderSetupDisclosure({ sends: SENDS, displayName: isClaudeCode ? "Claude Code" : toolType })}\n`
  );

  const session = await createPairingSession(apiBaseUrl, toolInstallationId, toolType, toolType === ASCENDA_TOOL_TYPE ? "Claude Code" : toolType);
  const code = session.deviceCode ?? session.code;

  const instructions = `${pairingConfirmLines(session.qrUrl, code).join("\n")}\n`;
  await writeStdout(`\n${instructions}Waiting for confirmation (expires ${session.expiresAt})...\n\n`);

  const deadline = Date.now() + 11 * 60 * 1000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    const status = await getPairingStatus(apiBaseUrl, session.pairingSessionId);
    if (status.status === "pending") continue;
    if (status.status !== "paired") {
      process.stderr.write(`Pairing ${status.status}. Run the command again for a fresh code.\n`);
      process.exitCode = 1;
      return;
    }
    const pairedId = status.toolInstallationId ?? toolInstallationId;
    if (!status.eventWriteToken) {
      process.stderr.write(
        "Paired, but the server did not deliver a write token. Disconnect this tool in the Ascenda app and run the command again.\n"
      );
      process.exitCode = 1;
      return;
    }
    const tokenFilePath = defaultTokenFilePath(pairedId);
    persistEventWriteToken(tokenFilePath, status.eventWriteToken);
    // The credentials file, not a shell export, is what the hooks read when
    // Claude Code is launched from the Dock with an empty environment — and
    // it is per tool, where the environment variable is per machine. Writing
    // it here is what lets a second agent pair without displacing this one.
    writeCredentials({ apiBaseUrl, toolInstallationId: pairedId, pairedAt: new Date().toISOString() });
    await writeStdout(
      `Paired. Write token saved to ${tokenFilePath}\n` +
      `Pairing saved to ${credentialsFilePath()}\n\n` +
      `Restart Claude Code and events flow. Nothing to add to your shell profile.\n\n`
    );
    return;
  }
  process.stderr.write("Timed out waiting for confirmation. Run the command again for a fresh code.\n");
  process.exitCode = 1;
}

/**
 * `join <code>` — join an organisation's study in Report mode. The
 * interactive flow (the question, the grants list, the poll loop) is shared
 * with every other CLI agent; see `runStudyJoin` in tool-kit's
 * `studyJoin.ts`. What is Claude Code's own is identity resolution, and
 * `loadConfigFromEnv` already does exactly the resolution `join` needs — the
 * same environment, then credentials, then token-store order every hook send
 * uses — so this reuses it rather than re-deriving it.
 */
async function runJoin(argv: string[]): Promise<number> {
  const joinCode = argv[0];
  if (!joinCode || joinCode.startsWith("-")) {
    process.stderr.write("Usage: ascenda-claude-hook join <code>\n");
    return 1;
  }

  let apiBaseUrl: string;
  let eventWriteToken: string;
  try {
    ({ apiBaseUrl, eventWriteToken } = loadConfigFromEnv());
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }

  return runStudyJoin({ apiBaseUrl, eventWriteToken, displayName: "Claude Code", joinCode });
}

/**
 * `squadron <booking reference> [--callsign <name>] [--aircraft <type>] [--colour <colour>]`:
 * take a seat in a Squadron sortie. The flow is shared; see `runSquadronJoin`
 * in tool-kit's `squadronJoin.ts`. A sortie is fed by this collector's
 * telemetry, so an unpaired machine pairs first, in the same run.
 */
async function runSquadron(argv: string[]): Promise<number> {
  const reference = argv[0];
  if (!reference || reference.startsWith("-")) {
    process.stderr.write("Usage: ascenda-claude-hook squadron <booking reference> [--callsign <name>] [--aircraft <type>] [--colour <colour>]\n");
    return 1;
  }
  const flag = (name: string): string | undefined => {
    const index = argv.indexOf(name);
    return index === -1 ? undefined : argv[index + 1];
  };

  let config: { apiBaseUrl: string; eventWriteToken: string };
  try {
    config = loadConfigFromEnv();
  } catch {
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      process.stderr.write("squadron needs an interactive terminal (stdin and stdout). Run it directly, not from a script or a pipe.\n");
      return 0;
    }
    await writeStdout("This machine isn't paired yet. A sortie reads its activity from the paired collector, so pair first.\n");
    await runPair();
    if (process.exitCode) return Number(process.exitCode);
    try {
      config = loadConfigFromEnv();
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      return 1;
    }
  }

  return runSquadronJoin({
    apiBaseUrl: config.apiBaseUrl,
    eventWriteToken: config.eventWriteToken,
    displayName: "Claude Code",
    bookingReference: reference,
    callsign: flag("--callsign"),
    aircraft: flag("--aircraft"),
    colour: flag("--colour") ?? flag("--color")
  });
}

/**
 * `object <purpose> [--undo]` — object to being counted for one purpose your
 * organisation counts unless you object, or withdraw that. Shared with every
 * other CLI agent; see `runStudyObjection` in tool-kit's `studyNotices.ts`.
 */
async function runObject(argv: string[]): Promise<number> {
  let apiBaseUrl: string;
  let eventWriteToken: string;
  try {
    ({ apiBaseUrl, eventWriteToken } = loadConfigFromEnv());
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
  return runStudyObjection({
    apiBaseUrl,
    eventWriteToken,
    commandPrefix: "npx @ascenda-one/claude-code-hooks",
    pairCommand: "npx @ascenda-one/claude-code-hooks pair",
    argv
  });
}

/**
 * Two modes on one binary. Hook events are the hot path (Claude Code spawns
 * this per prompt and per tool call); the lowercase management commands are
 * what a human types. Hook names are capitalised, so the two cannot collide.
 */
const MANAGEMENT_COMMANDS = new Set(["setup", "install", "status", "uninstall", "-h", "--help"]);

async function main(): Promise<void> {
  const command = process.argv[2];
  if (!command) {
    throw new Error(
      "Usage: ascenda-claude-hook <ClaudeHookEventName> | pair | join | squadron | object | doctor | watch | capture | setup | status | uninstall | plugin-sync"
    );
  }

  // These all run before the stdin read below, and must stay there: they
  // carry no hook payload, so reading stdin first hangs them forever on a pipe
  // nothing will ever write to.
  if (command === "pair") {
    await runPair();
    return;
  }
  if (command === "join") {
    setupExitCode = await runJoin(process.argv.slice(3));
    return;
  }
  if (command === "squadron") {
    setupExitCode = await runSquadron(process.argv.slice(3));
    return;
  }
  if (command === "object") {
    setupExitCode = await runObject(process.argv.slice(3));
    return;
  }
  if (command === "doctor") {
    await runDoctor();
    return;
  }
  // Opt-in, and never needed by the hooks: a person's own view of when their
  // agents will be done, read from their account. See watch.ts.
  if (command === "watch") {
    const { runWatch } = await import("./watch.js");
    setupExitCode = await runWatch(process.argv.slice(3), { pair: runPair });
    return;
  }
  // Local per-call file capture: on, off, status, report. No stdin.
  if (command === "capture") {
    const { runCaptureCommand } = await import("./capture.js");
    setupExitCode = await runCaptureCommand(process.argv.slice(3));
    return;
  }
  // A detached flusher an earlier hook started, not a hook: no stdin, and no
  // agent waiting on it. See backgroundDelivery.ts in tool-kit.
  if (command === OUTBOX_FLUSH_COMMAND) {
    await runFlush();
    return;
  }
  // Started in the background by the plugin's launcher, through
  // `npx -y`, to copy this release where the launcher runs it from. See
  // pluginBundle.ts in tool-kit.
  if (command === PLUGIN_SYNC_COMMAND) {
    setupExitCode = runPluginSync();
    return;
  }
  // The opt-in status line wrapper (`setup --capture-quota`). It reads the
  // status line input from stdin itself, so it sits with the commands that
  // don't take a hook payload.
  if (command === "statusline") {
    const { runStatusline } = await import("./statusline.js");
    setupExitCode = await runStatusline();
    return;
  }
  if (MANAGEMENT_COMMANDS.has(command)) {
    const { runSetup } = await import("./setup.js");
    setupExitCode = await runSetup(process.argv.slice(2));
    return;
  }
  if (!isClaudeHookEventName(command)) {
    throw new Error(
      `Unknown command "${command}". Expected a Claude Code hook name, "pair", "join", "squadron", "object", "doctor", "watch", "setup", "status" or "uninstall".`
    );
  }
  const hookName: ClaudeHookEventName = command;
  // First, and unconditionally: "has Claude Code ever run this hook" is the
  // question a silent install could not answer. See hookHealth.ts.
  stampLastHook(hookName);
  // At most once a day, brings a `setup` install's registration up to the
  // events this bundle handles. Local files only, nothing printed; see
  // hookRefresh.ts in tool-kit. The path check first, so a plugin or npx run
  // pays nothing for it. The plugin's launcher can run the setup bundle
  // in-process before its own first sync, so a plugin root rules it out too.
  if (runsFromInstalledBundle() && !process.env.CLAUDE_PLUGIN_ROOT) {
    try {
      const { refreshClaudeHooks } = await import("./setup.js");
      refreshClaudeHooks();
    } catch {
      // Never in the way of the event.
    }
  }

  const input = await readJsonFromStdin();

  // Per-call file capture: local, off by default, and before anything that
  // can fail on pairing or the network, because it owes nothing to either.
  // It reads the working tree and writes hashes under ~/.ascenda/capture;
  // none of it is ever put on an event. Never throws.
  if (hookName === "PreToolUse" || hookName === "PostToolUse" || hookName === "PostToolUseFailure") {
    const { captureForHook } = await import("./capture.js");
    await captureForHook(hookName, input);
  }

  // Everything that can put a line in front of the user is composed here and
  // written exactly once, below. Claude Code parses this hook's stdout as a
  // single JSON document, so two writes would produce `{...}{...}` and lose
  // *both* messages — which is how a fix for a silent-failure bug could
  // silently break the invites it shares a channel with.
  const contextParts: string[] = [];

  // Local, network-independent, and unconditional on pairing state: a
  // broken pairing (or the network being down) must not silently suppress
  // this too, so it is decided before anything that can fail below.
  if (hookName === "SessionStart" && isNewSessionStart(input) && process.env.ASCENDA_DISABLE_INTENTION_INVITE !== "true") {
    contextParts.push(INTENTION_INVITE);
  }

  // Same placement and the same reasoning as the intention invite above: local,
  // network-independent, and before anything that can fail, so a broken pairing
  // never silently costs the user the prompt.
  if (hookName === "PostToolUse" && milestoneInviting(input) && process.env.ASCENDA_DISABLE_MILESTONE_DEBRIEF !== "true") {
    contextParts.push(MILESTONE_DEBRIEF_INVITE);
  }

  // Read from the journal rather than from this process's own send, which has
  // not happened yet. That costs the notice one hook invocation — irrelevant
  // against an outage measured in hours, and it buys the fail-safe ordering
  // above: a local file read that cannot throw, decided before the network.
  const pending = pendingFailureNotice(hookName);
  if (pending) contextParts.push(pending.text);

  // Also a local read: the background sender fetched the release manifest,
  // and this only compares. See releaseCheck.ts in tool-kit.
  const release = pendingUpdateNotice(hookName, input) ?? await pendingPluginNotice(hookName, input);
  if (release) contextParts.push(release.text);

  if (contextParts.length > 0) {
    await writeStdout(JSON.stringify({
      hookSpecificOutput: { hookEventName: hookName, additionalContext: contextParts.join("\n\n") }
    }));
    // Only after the write has actually flushed: a notice recorded as
    // delivered but lost to a truncated pipe is the same bug again.
    if (pending) markFailureNotified(pending.stateFilePath, pending.state);
    release?.markShown();
  }

  // The live presence bus — deliberately above `loadConfigFromEnv()`, which
  // throws when this machine has never paired. The waterline is a local
  // display cue driven by a socket on this machine; it owes nothing to a
  // backend pairing, and gating it on one would leave the gauges dark for
  // exactly the people still setting Ascenda up. Same placement reasoning
  // as the two invites above: local, network-independent, before anything
  // that can fail.
  await emitLive(hookName, input);

  // The effort level rides on the first event that carries it and again only when
  // it changes, so the mapper is told what this session last sent. Recorded
  // as soon as the batch is mapped: from here the events are delivered,
  // queued or logged, and a value counts as sent in all three.
  const effortSessionId = getString(input, ["session_id", "sessionId"]);
  // The model follows the same rule: always on the opening event, then only
  // when the payload reports a different one.
  const mappedEvents = mapClaudeEvent(hookName, input, {
    lastSentEffortLevel: readSentEffortLevel(CLAUDE_EFFORT_STATE_AGENT, effortSessionId),
    lastSentModelId: readSentModelId(CLAUDE_EFFORT_STATE_AGENT, effortSessionId)
  });
  // How long a wait lasted, inferred from this hook ending one that an
  // earlier hook opened. Local file only; never blocks, never throws.
  const wait = trackWait(hookName, input);
  if (wait.suppressInterruption) {
    for (let i = mappedEvents.length - 1; i >= 0; i--) if (mappedEvents[i].eventType === "supervision_interruption") mappedEvents.splice(i, 1);
  }
  mappedEvents.push(...wait.events);
  const effortSent = sentEffortLevel(mappedEvents);
  if (effortSent) recordSentEffortLevel(CLAUDE_EFFORT_STATE_AGENT, effortSessionId, effortSent);
  const modelSent = sentModelId(mappedEvents);
  if (modelSent) recordSentModelId(CLAUDE_EFFORT_STATE_AGENT, effortSessionId, modelSent);
  if (hookName === "SessionEnd") {
    clearSentEffortLevel(CLAUDE_EFFORT_STATE_AGENT, effortSessionId);
    clearSentModelId(CLAUDE_EFFORT_STATE_AGENT, effortSessionId);
  }
  if (!mappedEvents.length) return;

  // Where this work happened, from the payload's own cwd. Derived here rather
  // than trusted to the environment: every hook payload names its working
  // directory, and events without a context hash are unattributable forever.
  // Env overrides (ASCENDA_WORKSPACE_HASH / ASCENDA_PROJECT_HASH) still win.
  const workContext = deriveWorkContext(getString(input, ["cwd"]) ?? process.cwd());
  if (workContext) {
    recordWorkContext(workContext);
    // And the same repository under the identity a code forge would give it,
    // computed from this checkout's own remote. Local dictionary write only,
    // silent on every failure path — see tool-kit's forgeProject.ts.
    recordForgeProjectAlias(workContext);
  }

  let config;
  try {
    config = loadConfigFromEnv();
  } catch (error) {
    // An install with no pairing is a mode, not a fault. `setup` records it in
    // the credentials file, either because it was asked not to pair or because
    // pairing could not finish, and delivery here is then a deliberate no-op:
    // nothing journalled, nothing thrown, nothing retried on the next event.
    // There is no backend to be unreachable and no token to be rejected, so
    // there is no outage to report — and a line per hook event would report one
    // several hundred times a day. `status` and `doctor` read the same file and
    // say which half is running.
    //
    // Everything local has already happened above: the session prompts, and the
    // live socket signal that never depended on a pairing in the first place.
    const unpaired = localOnlyInstall();

    // A skipped send must leave a trace. Without this line the journal's last
    // entry stays the last *successful* ship, and `doctor` reports a healthy
    // collector while every event is lost — twelve hours' worth on 26 Aug 2026.
    // It stays for every *unintended* absence: a revoked token, a cleared
    // token store, an id nobody can resolve. Those are outages and must shout.
    if (!unpaired && error instanceof MissingInstallationIdError) journalSkippedSend(error);

    // An unpaired install writes the local log unless someone turned it off:
    // you can read exactly what this tool would transmit, or build on it,
    // without ever pairing. A paired install whose send failed writes only if
    // a log was configured. Without one there is nowhere for the event to go.
    const logFile = resolveEventLogPath({ localOnly: unpaired });
    if (!logFile) {
      if (unpaired) return;
      throw error;
    }
    for (const event of mappedEvents) {
      logUnsent(logFile, event, workContext, getString(input, ["session_id", "sessionId"]) ?? null);
    }
    // Keeping a copy doesn't make a lost token less lost. An id with no token
    // still reports. A machine with no id and a log is running on the log alone.
    if (!unpaired && !(error instanceof MissingInstallationIdError)) throw error;
    return;
  }

  config.workspaceHash ??= workContext?.workspaceHash ?? null;
  config.projectHash ??= workContext?.projectHash ?? null;
  // Who was working, from the payload's own `session_id` — the same reasoning
  // as the cwd above, and the same reasoning the live gauge already applies
  // twenty lines up: the payload knows which session it came from, and the
  // environment this hook inherits does not have to.
  //
  // Without this every shipped row carried a null session unless someone had
  // exported ASCENDA_SESSION_ID, which nothing sets. A reader can't union
  // what it can't group: a session-less row gap-splits to a zero-length span,
  // so any per-day active time built from such rows falls back to
  // duration-bucket midpoints. The instants were always on the wire; the
  // identity that makes them poolable was not.
  config.sessionId ??= getString(input, ["session_id", "sessionId"]) ?? null;

  const client = new AscendaClient(config);

  // SessionEnd runs while Claude Code is exiting, and Claude Code kills a
  // hook that outlives its timeout. A send on a hung connection holds the
  // exit up for that whole timeout and is then killed before it can queue,
  // so the end is lost too. The outbox write takes milliseconds and survives
  // the exit; the next hook of this installation delivers it, whether that's
  // another open session's next tool call or the next SessionStart.
  if (hookName === "SessionEnd") {
    for (const event of mappedEvents) {
      if (!client.queue(event)) console.error("Ascenda telemetry not kept: the session end could not be written to the outbox.");
    }
    return;
  }

  // Into the outbox and straight back to Claude Code; a detached flusher sends
  // it. A send from here held the turn for a round trip on every event, and on
  // a hanging network for the whole hook timeout, after which Claude Code
  // killed the hook before the event was queued. See backgroundDelivery.ts.
  //
  // A hosted session sends inline: its container goes when the session does,
  // and an outbox in it goes too.
  if (!hookDeliveryInline() && claudeRuntime() !== "cloud") {
    for (const event of mappedEvents) {
      if (!client.queue(event)) console.error("Ascenda telemetry not kept: the event could not be written to the outbox.");
    }
    startBackgroundFlush({ outboxFilePath: client.outboxFilePath() });
    return;
  }

  for (const event of mappedEvents) {
    const result = await client.send(event);
    if (result === "accepted") continue;

    // Kept for `doctor` and for anyone running the hook by hand — but never
    // relied upon. Claude Code discards a hook's stderr when it exits 0, and
    // this process always exits 0 by design, so nothing written here reaches
    // the user. The durable record is the journal the send just wrote; the
    // user-facing channel is the notice composed above.
    console.error(explainRejection(result));
    return;
  }
}

/** The flusher: this installation's pairing, one drain, and out. Silent, since nothing reads its output. */
const PLUGIN_SYNC_COMMAND = "plugin-sync";

function runPluginSync(): number {
  try {
    const outcome = installPluginBundle({ name: "claude-code-hooks" });
    console.log(describePluginBundleOutcome(outcome, pluginBundlePaths("claude-code-hooks").bundle));
    return 0;
  } catch (error) {
    console.error(`plugin-sync: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

async function runFlush(): Promise<void> {
  let config;
  try {
    config = loadConfigFromEnv();
  } catch {
    return;
  }
  await new AscendaClient(config).flushOutbox();
}

/**
 * Journals an attempt that could not name its installation, under the tool
 * type's placeholder id — the one journal that needs no id to locate.
 * `consecutiveFailures` and `failingSince` then read as "how many, since
 * when", which is what `doctor` prints.
 */
function journalSkippedSend(error: MissingInstallationIdError): void {
  recordSendOutcome(resolveStateFilePath(), unresolvedToolInstallationId(ASCENDA_TOOL_TYPE), "skipped_no_installation_id", {
    detail: error.candidates.length === 0
      ? "no ASCENDA_TOOL_INSTALLATION_ID, no credentials.json pairing, no claude_code token file"
      : `no ASCENDA_TOOL_INSTALLATION_ID, no credentials.json pairing, ${error.candidates.length} claude_code token files (${error.candidates.join(", ")})`
  });
}

function explainRejection(result: IngestResult): string {
  if (result === "consent_missing") return "Ascenda telemetry rejected: renew IDE telemetry consent in the Ascenda app.";
  if (result === "auth_failed") return "Ascenda telemetry rejected: event write token invalid or revoked. Re-pair with `npx @ascenda-one/claude-code-hooks pair`.";
  if (result === "transport_error") return "Ascenda telemetry not delivered: the ingest endpoint could not be reached; the event is kept in the outbox.";
  return `Ascenda telemetry rejected: ${result}`;
}

/**
 * Whisper this hook's moment to the desktop app's waterline gauges. Which
 * hooks speak, and as what, is {@link liveEventFor}'s decision.
 *
 * Never throws: {@link emitLiveSignal} already swallows everything, and the
 * try/catch is belt-and-braces so a future change here can't take a user's
 * turn down with it.
 */
async function emitLive(hookName: ClaudeHookEventName, input: ClaudeHookInput): Promise<void> {
  let event: LiveBusEvent | undefined;
  try {
    event = liveEventFor(hookName, input);
  } catch {
    return;
  }
  if (!event) return;

  try {
    const prompt = event === "prompt_submitted"
      ? getString(input, ["prompt", "userPrompt", "message"])
        ?? getNestedString(input, [["payload", "prompt"], ["payload", "message"]])
      : undefined;

    // Whether this turn came out of the queue. Claude Code labels user turns
    // with `promptSource`, and "queued" is one of its values — confirmed in
    // real transcripts. Read defensively across the plausible spellings and
    // omitted entirely when absent, because whether the *hook* payload
    // carries the field (the transcript certainly does) is the open question
    // this is here to answer: an older Claude Code, or a payload that never
    // carried it, must look exactly like today rather than like "not queued".
    const promptSource = event === "prompt_submitted"
      ? getString(input, ["promptSource", "prompt_source"])
      : undefined;
    const queued = promptSource === undefined ? undefined : promptSource === "queued";

    const backgroundTasks = event === "stop" ? countBackgroundTasks(input) : undefined;
    // Only StopFailure says why (P-D64.1). Read from the payload's `error`
    // field alone, never the message: `rate_limit` is a usage limit
    // and anything else, missing included, is `error`. A `halted` from the
    // idle prompt carries no errorKind.
    const errorKind = hookName === "StopFailure" && event === "halted"
      ? (getString(input, ["error"]) === "rate_limit" ? "rate_limit" : "error")
      : undefined;
    // When a usage limit lifts and Claude Code will carry on by itself
    // (P-D64.2). The time is only in the message, so this is the one place
    // the hook reads it, in memory; just the number goes on the wire.
    const resumesAt = errorKind === "rate_limit"
      ? usageLimitResumesAt(input)
      : undefined;

    // The `claude` process itself. Its session id changes on /clear,
    // /compact and resume while the process carries on, so the app keys the
    // stream by this when it's present and can tell when the process exits.
    // Looked up under the Claude Code rule whatever ASCENDA_TOOL_TYPE says:
    // the override renames the stream, not the binary.
    // An npm install running under `node` is found by its install path, and
    // the signal says so, so the app checks the arguments as well.
    const agent = findAgentProcess(AGENT_PROCESS.claude_code);

    // The set the registration names (`--hook-set`), so the app can tell an
    // install that predates StopFailure. Absent on an unflagged one, which
    // the app reads as set 1.
    const hookSet = readHookSet(process.argv);
    // Claude Code exports CLAUDE_PLUGIN_ROOT to plugin hooks only. It tells
    // the app to name a plugin update, not `setup`, for an out-of-date set.
    // `true` or undefined, never false (P-D64.3).
    const viaPlugin = readViaPlugin(process.env);

    await emitLiveSignal({
      tool: process.env.ASCENDA_TOOL_TYPE ?? "claude_code",
      // Concurrent sessions must count as separate streams for the X gauge.
      // Without a session id every window collapses into one, so fall back to
      // this process's parent — still per-session in practice, since Claude
      // Code spawns hooks from the session process.
      session: getString(input, ["session_id", "sessionId"])
        ?? process.env.ASCENDA_SESSION_ID
        ?? `ppid-${process.ppid}`,
      ...livePidFields(agent),
      event,
      ...(prompt !== undefined ? { sizeBucket: bucketPromptSize(prompt) } : {}),
      ...(queued !== undefined ? { queued } : {}),
      ...(backgroundTasks !== undefined ? { backgroundTasks } : {}),
      ...(hookSet !== undefined ? { hookSet } : {}),
      ...(viaPlugin === true ? { viaPlugin } : {}),
      ...(errorKind !== undefined ? { errorKind } : {}),
      ...(resumesAt !== undefined ? { resumesAt } : {})
    });
  } catch {
    // A cosmetic gauge is never worth a word in the user's transcript.
  }
}

/**
 * The `resumesAt` for a rate-limited StopFailure, or undefined. Only when
 * `autoContinueAtUsageLimit` is on, because otherwise nothing happens at the
 * reset and there's nothing to wait for; and only for a reset within six
 * hours, which leaves weekly limits out. The time comes from the stored
 * status line quota when a window there is exhausted (quotaSnapshot.ts),
 * and from the message text otherwise.
 */
function usageLimitResumesAt(input: ClaudeHookInput): number | undefined {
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
function countBackgroundTasks(input: ClaudeHookInput): number | undefined {
  const tasks = input.background_tasks;
  if (!Array.isArray(tasks)) return undefined;
  return tasks.filter((task) => {
    const status = task && typeof task === "object" ? (task as Record<string, unknown>).status : undefined;
    return typeof status !== "string" || !ENDED_TASK_STATUSES.has(status);
  }).length;
}

const ENDED_TASK_STATUSES = new Set(["completed", "failed", "killed", "stopped", "cancelled"]);

/**
 * The one-time notice for a collector that is failing right now.
 *
 * This is the only channel that reaches a person while they work — stderr is
 * discarded at exit 0, and `lastSeenAt` in the app cannot tell a dead token
 * from a night's sleep. It is deliberately kept to the Gentle Path: state the
 * fact, name the remedy, and say it once. `notifiedFailingSince` is what makes
 * "once" true — it is stamped with the episode, not the attempt, so several
 * hundred failing tool calls produce exactly one line.
 *
 * Restricted to the two hooks whose payload Claude Code reads back as context.
 * `SessionStart` is what makes an overnight outage visible: the notice waits in
 * the journal and lands at the top of the next session.
 */
function pendingFailureNotice(hookName: ClaudeHookEventName): { text: string; state: CollectorState; stateFilePath: string } | undefined {
  if (hookName !== "SessionStart" && hookName !== "PostToolUse") return undefined;
  if (process.env.ASCENDA_DISABLE_FAILURE_NOTICE === "true") return undefined;

  // The same resolution the send itself uses, so a notice is never read from
  // a different installation's journal than the one being written to.
  let toolInstallationId: string;
  try {
    toolInstallationId = resolveToolInstallationId().toolInstallationId;
  } catch {
    return undefined;
  }

  const stateFilePath = resolveStateFilePath(toolInstallationId);
  const state = readCollectorState(stateFilePath);
  if (!shouldAnnounceFailure(state) || !state) return undefined;

  const since = state.lastSuccessAt ? `since ${state.lastSuccessAt}` : "and has never succeeded on this machine";
  return {
    text:
      `Ascenda note: work telemetry has not been reaching Ascenda ${since} ` +
      `(${describeOutcome(state)}). Your work is unaffected and nothing was lost from this session. ` +
      `Run \`npx @ascenda-one/claude-code-hooks doctor\` for details, or ` +
      `\`npx @ascenda-one/claude-code-hooks pair\` to reconnect. This note appears once.`,
    state,
    stateFilePath
  };
}

/**
 * The note for an install that a newer release has passed, at the start of a
 * new session.
 *
 * Only for the bundle `setup` installed. The plugin and `npx` run what npm
 * serves, and telling a plugin user to run `setup` would register every hook
 * twice. An unpaired install is left out: it never fetched the manifest, and
 * it gets no note about one.
 */
function pendingUpdateNotice(hookName: ClaudeHookEventName, input: ClaudeHookInput): { text: string; markShown: () => void } | undefined {
  if (hookName !== "SessionStart" || !isNewSessionStart(input)) return undefined;
  try {
    if (!runsFromInstalledBundle() || localOnlyInstall()) return undefined;
    return pendingReleaseNotice({ setupCommand: "npx -y @ascenda-one/claude-code-hooks setup", agentName: "Claude Code" });
  } catch {
    return undefined;
  }
}

/** The plugin's half: its `hooks.json` is behind the code npx runs. See pluginHookSet.ts. */
async function pendingPluginNotice(hookName: ClaudeHookEventName, input: ClaudeHookInput): Promise<{ text: string; markShown: () => void } | undefined> {
  if (hookName !== "SessionStart" || !isNewSessionStart(input)) return undefined;
  try {
    const { HOOK_SET } = await import("./setup.js");
    return pendingPluginHookSetNotice({ currentSet: HOOK_SET });
  } catch {
    return undefined;
  }
}

function describeOutcome(state: CollectorState): string {
  // The caller already wraps this in parentheses, so the status is joined with
  // a comma rather than nested brackets.
  const status = state.httpStatus ? `, HTTP ${state.httpStatus}` : "";
  switch (state.lastOutcome) {
    case "auth_failed": return `the write token was rejected${status}`;
    case "consent_missing": return `the telemetry consent lease has lapsed${status}`;
    case "validation_failed": return `the events were refused as invalid${status}`;
    case "transport_error": return `the ingest endpoint could not be reached${status}`;
    case "outbox_discarded": return `the outbox overflowed and ${state.outboxDiscarded?.lastCount ?? "some"} queued events were discarded`;
    default: return `last outcome ${state.lastOutcome}${status}`;
  }
}

/**
 * Resolves only once the bytes have left this process.
 *
 * `main()` ends in `process.exit(0)`, which does not wait for a pending write
 * to a pipe — and this hook's stdout is always a pipe. An un-awaited write here
 * could be truncated to nothing, taking the session's context injection with
 * it, intermittently and with no error anywhere.
 */
function writeStdout(text: string): Promise<void> {
  return new Promise((resolve) => {
    process.stdout.write(text, () => resolve());
  });
}

/**
 * What we needed on 17 Aug 2026 and had to reconstruct by reading `dist/`.
 *
 * Answers the four questions a stalled collector raises, in order: who am I,
 * do I hold a credential, what happened last time I tried, and does it work
 * right now. The last one is a real send rather than a reachability ping —
 * a `/health` that returns 200 while ingest 403s is exactly the reassurance
 * that made this bug expensive.
 */
async function runDoctor(): Promise<void> {
  const ui = terminalStyle();
  const lines: string[] = [ui.bold("Ascenda doctor"), ""];
  // The local half first: it needs no pairing, so it is the whole story for
  // an install that has none, and the first thing to rule out for one that does.
  try {
    lines.push(...await localSignalLines(process.env.CLAUDE_PROJECT_DIR ?? process.cwd()), "");
  } catch (error) {
    lines.push(`  Live signal           (could not be checked: ${error instanceof Error ? error.message : String(error)})`, "");
  }
  try {
    const { claudeRefreshAdapter } = await import("./setup.js");
    const versionLines = hookRegistrationDoctorLines({
      adapter: claudeRefreshAdapter(),
      installedBundleVersion: installedBundleVersion(`${hookBinPath()}.version`),
      setupCommand: "npx -y @ascenda-one/claude-code-hooks setup",
      tidy: (file) => tidyHomePath(file, os.homedir())
    });
    lines.push(`  ${ui.bold(versionLines[0].trim())}`, ...versionLines.slice(1), "");
  } catch (error) {
    lines.push(`  Hook versions         (could not be checked: ${error instanceof Error ? error.message : String(error)})`, "");
  }
  const unpaired = localOnlyInstall();
  lines.push(`  ${ui.bold("Local events")}  ${describeEventLog(resolveEventLog({ localOnly: unpaired }), "npx @ascenda-one/claude-code-hooks setup")}`, "");
  // Named for what it does for the person, and marked optional when it is
  // off by choice: under a bare "Telemetry" heading, a column of "none"
  // read as a failed install to someone who had only wanted the saver.
  lines.push(unpaired
    ? `  ${ui.bold("Account sync")} ${ui.dim("(optional; this install isn't paired)")}`
    : `  ${ui.bold("Account sync")} ${ui.dim("(Telemetry)")}`);
  const telemetryStart = lines.length;
  const finish = async () => {
    // Off by choice, every row but these two says "none" in its own words,
    // and nine of those read as a list of faults.
    if (unpaired) {
      const kept = lines.slice(telemetryStart).filter((line) => !isTelemetryRow(line) || /^  (Installation id|Mode) /.test(line));
      lines.splice(telemetryStart, lines.length - telemetryStart, ...kept);
    }
    for (let i = telemetryStart; i < lines.length; i++) lines[i] = markTelemetryLine(ui, lines[i], unpaired);
    await writeStdout(`${lines.join("\n")}\n`);
  };
  const apiBaseUrl = (process.env.ASCENDA_API_BASE_URL ?? "https://api.ascenda.one").replace(/\/$/, "");
  // An install with no pairing has to read as installed here, because it is.
  // Every line below that would otherwise report a missing token as a fault
  // checks `unpaired` first.

  lines.push(`  API base URL          ${apiBaseUrl}`);

  // Resolved exactly as a hook would, so `doctor` reports the installation the
  // hooks actually use — and says where it came from, because "the id is set
  // in my shell" and "the id reaches a Dock-launched app" are different facts.
  let resolved: ResolvedInstallationId;
  try {
    resolved = resolveToolInstallationId();
  } catch (error) {
    lines.push(`  Installation id       (unresolved — ${error instanceof Error ? error.message : String(error)})`);
    lines.push(...skippedSendLines(undefined));
    lines.push("", "  Not paired on this machine. Run:", `    ${selfCommand()} pair`);
    await finish();
    return;
  }

  const { toolInstallationId } = resolved;
  lines.push(`  Installation id       ${toolInstallationId}`);
  lines.push(`  Id source             ${describeIdSource(resolved)}`);
  const tokenFilePath = process.env.ASCENDA_EVENT_WRITE_TOKEN_FILE ?? defaultTokenFilePath(toolInstallationId);
  lines.push(`  Token file            ${tokenFilePath}`);
  lines.push(`  Token                 ${describeToken(tokenFilePath, unpaired)}`);
  // Stated after the token, because the token is what decides it: "paired" on
  // a machine holding none can send nothing, and saying otherwise here would
  // contradict the line above it.
  const hasToken = fs.existsSync(tokenFilePath) || Boolean(process.env.ASCENDA_EVENT_WRITE_TOKEN);
  lines.push(`  Mode                  ${unpaired
    ? "not paired. The live signal works; nothing is sent to Ascenda's servers"
    : hasToken
      ? "paired — local features and telemetry active"
      : "paired, but no token on this machine — local features active, nothing can be sent"}`);

  const stateFilePath = resolveStateFilePath(toolInstallationId);
  lines.push(`  Journal               ${stateFilePath}`);
  const state = readCollectorState(stateFilePath);
  if (!state) {
    // Now a distinguishable state rather than an ambiguous silence: no journal
    // means no send was ever attempted by a build that writes one. On an
    // install with no pairing that is the resting state, not a gap.
    lines.push(unpaired
      ? "  Last outcome          (none — nothing is sent from an install with no pairing)"
      : "  Last outcome          (no journal yet — no send attempted since this version was installed)");
  } else {
    lines.push(`  Last attempt          ${state.lastAttemptAt}`);
    lines.push(`  Last success          ${state.lastSuccessAt ?? "never"}`);
    lines.push(`  Last outcome          ${state.lastOutcome}${state.httpStatus ? ` (HTTP ${state.httpStatus})` : ""}`);
    if (state.errorCode) lines.push(`  Error code            ${state.errorCode}`);
    if (state.detail) lines.push(`  Detail                ${state.detail}`);
    lines.push(`  Consecutive failures  ${state.consecutiveFailures}`);
    if (state.failingSince) lines.push(`  Failing since         ${state.failingSince}`);
  }
  lines.push(...skippedSendLines(stateFilePath));
  lines.push(...outboxLines(toolInstallationId, state));

  if (unpaired) {
    lines.push(
      "",
      "  Not paired, which is fine: the screen saver, the live view and the local",
      "  event log work without it. Nothing leaves this machine and nothing is queued.",
      "  To send your sessions to Ascenda's servers, so they appear in the app:",
      `    ${ui.cyan(`${selfCommand()} pair`)}`
    );
    await finish();
    return;
  }

  lines.push("", "  Live round trip...");
  lines.push(`  ${await liveRoundTrip()}`);
  await finish();
}

/** `  <label padded to 22><value>`, the shape every telemetry row is pushed in. */
function isTelemetryRow(line: string): boolean {
  // Labels are at most 20 characters, so a row always has two spaces before
  // its value. Prose that happens to have a space at column 23 does not.
  return line.length > 24 && line.startsWith("  ") && line[2] !== " " && line[22] === " " && line[23] === " " && line[24] !== " ";
}

/**
 * Gives a telemetry row the same mark column as the live-signal rows above
 * it. Rows are `  <label>  <value>` with the label in the first 22 columns;
 * anything else (blank lines, prose, continuations) passes through. When the
 * install isn't paired by choice, the rows describe something switched off,
 * so they are dimmed rather than marked as faults.
 */
function markTelemetryLine(ui: TerminalStyle, line: string, unpaired: boolean): string {
  if (!isTelemetryRow(line)) return unpaired ? ui.dim(line) : line;
  const label = line.slice(2, 24).trim();
  const value = line.slice(24);
  const failed = /FAILED|missing|no token for|rejected/.test(value);
  const row = doctorRow(ui, failed ? "bad" : /^(paired —|OK)/.test(value) ? "ok" : "info", label, value);
  return unpaired ? ui.dim(row) : row;
}

async function liveRoundTrip(): Promise<string> {
  let config;
  try {
    config = loadConfigFromEnv();
  } catch (error) {
    return `skipped — ${error instanceof Error ? error.message : String(error)}`;
  }

  // A real, low-severity event through the real sender: same endpoint, same
  // token, same consent scope as every hook. Anything narrower can pass while
  // the path that matters fails.
  const result = await new AscendaClient(config).send({ eventType: "editor_activity", severity: "low", metadata: {} });
  if (result === "accepted") return "OK — event accepted by the ingest endpoint.";
  return `FAILED — ${explainRejection(result)}`;
}

function describeIdSource(resolved: ResolvedInstallationId): string {
  switch (resolved.source) {
    case "env": return "env (ASCENDA_TOOL_INSTALLATION_ID)";
    case "credentials": return "credentials file (~/.ascenda/credentials.json)";
    case "disk": return `disk (token file ${defaultTokenFilePath(resolved.toolInstallationId)})`;
  }
}

/**
 * The attempts that were skipped because no installation id could be
 * resolved. Read from the unresolved-installation journal, which is where
 * {@link journalSkippedSend} writes; shown whenever it exists, resolved id or
 * not, because a gap that has since been fixed is still a gap in the data.
 * Skipped when it is the very file already printed above.
 */
function skippedSendLines(alreadyShown: string | undefined): string[] {
  const stateFilePath = resolveStateFilePath();
  if (stateFilePath === alreadyShown) return [];
  const state = readCollectorState(stateFilePath);
  if (!state) return [];

  const since = state.failingSince ? ` since ${state.failingSince}` : "";
  return [
    `  Skipped sends         ${state.consecutiveFailures}${since} — no installation id could be resolved (last ${state.lastAttemptAt})`,
    ...(state.detail ? [`  Skipped because       ${state.detail}`] : []),
    `  Skipped-send journal  ${stateFilePath}`
  ];
}

/**
 * The outbox is the honest health answer. `consecutiveFailures` resets on
 * the first success after an outage; a non-empty outbox says events from
 * that outage are still on this machine, and the cumulative discard record
 * says how many never will be delivered — both survive the recovery.
 */
function outboxLines(toolInstallationId: string, state: CollectorState | undefined): string[] {
  const outboxFilePath = resolveOutboxFilePath(toolInstallationId);
  const lines: string[] = [`  Outbox                ${outboxFilePath}`];

  const summary = readOutboxSummary(outboxFilePath);
  if (!summary || summary.depth === 0) {
    lines.push("  Outbox depth          0 (nothing waiting)");
  } else {
    const oldest = summary.oldestQueuedAt ? ` — oldest queued ${summary.oldestQueuedAt} (${describeAge(summary.oldestQueuedAt)} ago)` : "";
    lines.push(`  Outbox depth          ${summary.depth} waiting${oldest}`);
  }
  if (summary && summary.unreadableLines > 0) {
    lines.push(`  Outbox unreadable     ${summary.unreadableLines} line(s) did not parse — discarded and journaled on the next hook`);
  }

  // On by default since 16 Sep 2026; the doors dedupe replays on idempotencyKey
  // on idempotencyKey; a drain against a door that does not would land every
  // queued event a second time.
  lines.push(`  Outbox drain          ${outboxDrainEnabled() ? "on (queued events are replayed, oldest first)" : "off — queued events are kept and bounded, not sent"} — ${OUTBOX_DRAIN_ENV_VAR}`);
  lines.push(`  Delivery              ${
    claudeRuntime() === "cloud" ? "inline (hosted session)"
      : hookDeliveryInline() ? `inline — ${HOOK_DELIVERY_ENV_VAR} or ${OUTBOX_DRAIN_ENV_VAR}`
        : "background sender (the hook queues and returns)"
  }`);

  const discarded = state?.outboxDiscarded;
  if (discarded) {
    const reasons = Object.entries(discarded.lastReasons).map(([reason, count]) => `${count} ${reason}`).join(", ");
    const reach = discarded.lastOldestQueuedAt ? `, reaching back to ${discarded.lastOldestQueuedAt}` : "";
    lines.push(`  Outbox discarded      ${discarded.total} total; last ${discarded.lastCount} at ${discarded.lastAt} (${reasons}${reach})`);
  }
  return lines;
}

function describeAge(isoTimestamp: string): string {
  const ms = Date.now() - Date.parse(isoTimestamp);
  if (!Number.isFinite(ms) || ms < 0) return "0m";
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ${minutes % 60}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

function describeToken(tokenFilePath: string, unpaired: boolean): string {
  try {
    if (!fs.existsSync(tokenFilePath)) {
      if (process.env.ASCENDA_EVENT_WRITE_TOKEN) return "from ASCENDA_EVENT_WRITE_TOKEN (no file)";
      // Absent because nobody paired, which is not the same fault as absent
      // from an install that did.
      return unpaired ? "none — this install has no pairing" : "MISSING — run `pair`";
    }
    const stat = fs.statSync(tokenFilePath);
    const ageDays = Math.floor((Date.now() - stat.mtimeMs) / 86_400_000);
    return `present, last written ${stat.mtime.toISOString()} (${ageDays}d ago)`;
  } catch (error) {
    return `unreadable — ${error instanceof Error ? error.message : String(error)}`;
  }
}

/**
 * Record an event the opt-in local log should see even though no send was
 * attempted, because this machine has no pairing.
 *
 * The id is a placeholder because there is no pairing to name — `not_sent`
 * plus this value is what distinguishes these lines from delivered ones.
 */
function logUnsent(
  logFile: string,
  event: MappedAscendaEvent,
  workContext: WorkContext | null,
  sessionId: string | null
): void {
  const payload = buildEventPayload({
    toolInstallationId: `${ASCENDA_TOOL_TYPE}:unpaired`,
    source: "claude_code",
    // The payload's session, same as a delivered row — this log exists so
    // someone unpaired can see exactly what would be transmitted, and a field
    // that reads null here but not on the wire would misinform the one person
    // using it for that.
    sessionId: envOverride("ASCENDA_SESSION_ID") ?? sessionId,
    workspaceHash: envOverride("ASCENDA_WORKSPACE_HASH") ?? workContext?.workspaceHash ?? null,
    projectHash: envOverride("ASCENDA_PROJECT_HASH") ?? workContext?.projectHash ?? null
  }, event);
  appendEventLog(logFile, { loggedAt: new Date().toISOString(), delivery: "not_sent", payload });
}

async function readJsonFromStdin(): Promise<ClaudeHookInput> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};

  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  return parsed as ClaudeHookInput;
}

/**
 * Only the management commands set this. Hook invocations always exit 0 —
 * see the comment below.
 */
let setupExitCode: number | undefined;

main()
  .catch((error) => {
    // Never exit non-zero *on a hook path*: Claude Code treats exit 2 as a
    // blocking error and feeds stderr back to the model, and any other non-zero
    // code surfaces in the user's transcript. Failing to report telemetry is not
    // a failure of the user's work, so problems are journalled and swallowed.
    // `doctor` is the place to diagnose them.
    console.error(error instanceof Error ? error.message : String(error));
  })
  // Two independent sources, and neither may swallow the other. `setup` and
  // `status` return a code directly (which is what lets `status` gate a
  // devcontainer or CI step); `pair` reports a timeout or a decline through
  // `process.exitCode`. No hook path sets either, so the hooks' always-zero
  // guarantee is unchanged.
  .finally(() => process.exit(setupExitCode ?? process.exitCode ?? 0));
