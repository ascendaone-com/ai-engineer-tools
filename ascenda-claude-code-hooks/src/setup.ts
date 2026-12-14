import * as crypto from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { ascendaHome, extraClaudeProfileDirs, createPairingAttempt, pairingAttemptLines, pairingJoinOutcome, settleStudyJoin, writePairingJoinOutcome, describeEventLog, parseEventLogFlag, resolveEventLog, writeEventLogSetting, writeRepoKeysSetting, writeHookRefreshSetting, forgetHookRegistration, hookRefreshOffReason, readLastHookRefresh, recordHookRegistration, refreshHookRegistrations, runsFromInstalledBundle, hookRunnerCommand, installHookRunner, terminalStyle, defaultTokenFilePath, COLLECTOR_VERSION, describeCollectorVersion, describeReleaseCheck, installedBundleVersion, describeHookSetChanges, getPairingStatus, hookSetArgument, hookSetChanges, hookSetOfCommand, initiativesStatusLines, persistEventWriteToken, readTokenFile, renderSetupDisclosure, replaceSettingsFile, studyNoticeStatus } from "@ascenda-one/tool-kit";
import type { DisclosureFamily, HookRefreshAdapter, HookRefreshResult, PairingAttempt, Tone } from "@ascenda-one/tool-kit";
import type { PairingStatusResponse } from "@ascenda-one/tool-contract";
import { DEFAULT_API_BASE_URL, envOverride, localOnlyInstall } from "./config.js";
import { describeAge, readLastHook, resolveHookNode } from "./hookHealth.js";
import { LAUNCHER_OPTIONS } from "./launcher.js";
import { claudeConfigDir, credentialsFilePath, hookBinPath, selfCommand, hookBundlePath, hookNoNodePath, hookNodeRecordPath, readCredentials, removeCredentials, writeCredentials } from "./paths.js";
import type { MachineCredentials } from "./paths.js";
import { ASCENDA_TOOL_TYPE } from "./types.js";
import { quotaSnapshotPath } from "./quotaSnapshot.js";
import { describePluginOverlap, enabledAscendaPlugin, pluginOverlap, REMOVE_HOOKS_COMMAND } from "./pluginOverlap.js";
import type { PluginOverlap } from "./pluginOverlap.js";
import { statuslineChainPath, readChain } from "./statusline.js";
import type { StatusLineSetting } from "./statusline.js";

/**
 * Hook events worth registering.
 *
 * **This list and the mapper are one change, always.** A hook mapped but not
 * registered never fires; a hook registered but not mapped spawns a process to
 * send nothing. Both halves have been wrong here before: `PostToolUseFailure`
 * was mapped and unregistered, so every failed tool call was silently zero
 * until v0.1.24, and `Notification` was unregistered *because* it mapped to
 * nothing — two absences that each justified the other.
 *
 * `Notification` is how Claude Code signals it has stopped and is waiting on
 * the person. That is the interruption leg, and it is not the same event as
 * `AskUserQuestion`, which rides `ai_tool_call_started` and is counted
 * separately. Registering it costs one process per wait — a rate bounded by
 * how often a human is asked, not by tool volume.
 *
 * `PostToolUseFailure` is where Claude Code reports a tool call that failed; a
 * failure never reaches `PostToolUse`. Leaving it out drops every failed call.
 *
 * `StopFailure` fires instead of `Stop` when an API error (a rate limit, an
 * overloaded server, an expired login) ends the turn. It sends
 * `ai_turn_halted`, and `emitLive` in cli.ts puts `halted` on the live
 * signal. Without it a halted turn has a start and no end, both on the
 * server and on the gauge, and reads as running until the session goes
 * stale. Its rate is bounded by API errors, so it costs almost nothing.
 *
 * `SessionEnd` closes the session `SessionStart` opened. It writes the end to
 * the outbox and never waits on the network, so it fits the shared 1.5s
 * Claude Code gives these hooks by default. It gets the same 5s timeout as
 * the rest anyway: Node's startup, or npx resolving the package on a plugin
 * install's first run, can eat most of 1.5s on a slow machine.
 *
 * `SubagentStart` and `SubagentStop` mark a subagent's span under its parent
 * session. They're registered with no matcher, so every agent type fires them,
 * including the empty type Claude Code's internal agents stop with. Their rate
 * is one pair per subagent run, well below tool volume.
 */
const HOOK_EVENTS = ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PostToolUseFailure", "PreCompact", "PostCompact", "Stop", "StopFailure", "Notification", "SessionEnd", "SubagentStart", "SubagentStop", "PermissionRequest", "PermissionDenied"] as const;

/**
 * The version of {@link HOOK_EVENTS}, written onto every registered command
 * as `--hook-set <n>` and copied onto each live signal, so the desktop app
 * can tell an install that predates `StopFailure` and say how to upgrade it.
 *
 * Set 1 is every registration without the flag. Set 2 added `StopFailure`
 * and `Notification`, eleven events. Set 3 is the thirteen above, adding
 * `SubagentStart` and `SubagentStop`. Set 4 is the fifteen, adding
 * `PermissionRequest` and `PermissionDenied`. Bump this whenever the list changes,
 * along with the plugin's `hooks/hooks.json` and `kCurrentHookSets` in the
 * app.
 */
export const HOOK_SET = 4;

/**
 * Claude Code's default timeout for `command` hooks is 600s. Telemetry that
 * cannot complete in a few seconds is not worth waiting for, and a hung request
 * would otherwise stall the user's turn.
 */
const HOOK_TIMEOUT_SECONDS = 5;

/** Identifies our entries so re-running replaces them instead of appending duplicates. */
const HOOK_MARKER = "ascenda-claude-hook";

/**
 * What this adapter sends beyond the families every collector sends.
 *
 * Claude Code is the richest emitter in the repo, and each of these is a key
 * its mapper actually writes: `modelId`/`modelClass` on SessionStart and
 * `effortLevel`/`effortClass` there and on each change, the
 * `autonomyMode` posture on most events, `gitAction` and `milestoneKind` off a
 * recognised bash command, `linesChangedBucket` and `userModified` on a file
 * write, `interruptionKind` on a Notification, and `subagentId` and
 * `subagentClass` on a subagent's start and stop.
 *
 * It omits `context` deliberately: compaction and pressure events are sent,
 * but no occupancy figure rides them, and the context line would claim one.
 */
export const SENDS: readonly DisclosureFamily[] = ["model", "posture", "git", "edits", "waiting", "subagents", "forge", "turns"];

type Scope = "project" | "user";

type Options = {
  apiBaseUrl?: string;
  toolInstallationId?: string;
  token?: string;
  scope: Scope;
  projectDir: string;
  dryRun: boolean;
  /** False under `--no-pair`: install the local half and stop there. */
  pair: boolean;
  /** `--event-log`'s value: a path or `off`. Absent leaves the saved setting alone. */
  eventLog?: string;
  /** `--repo-keys` (true) or `--no-repo-keys` (false). Absent leaves the saved setting alone. */
  repoKeys?: boolean;
  /** `--capture-quota` (true) or `--no-capture-quota` (false). Absent leaves the status line alone. */
  captureQuota?: boolean;
  /** `--hook-refresh` (true) or `--no-hook-refresh` (false). Absent leaves the saved setting alone. */
  hookRefresh?: boolean;
  action: "install" | "status" | "uninstall" | "remove-hooks" | "help";
};

const USAGE = `ascenda-claude-hook setup — wire Claude Code to Ascenda telemetry

  npx @ascenda-one/claude-code-hooks setup [options]
  npx @ascenda-one/claude-code-hooks status [--scope project|user]
  npx @ascenda-one/claude-code-hooks doctor
  npx @ascenda-one/claude-code-hooks pair [--tool-type <type>]
  npx @ascenda-one/claude-code-hooks uninstall
  npx @ascenda-one/claude-code-hooks remove-hooks
  npx @ascenda-one/claude-code-hooks object <purpose> [--undo]

  doctor  prints the send journal, outbox and one live round trip
  pair    prints a code to paste into the app, then waits for confirmation
  remove-hooks
          takes setup's hook entries out of Claude Code's settings and keeps
          the pairing: for a machine that uses the Ascenda plugin
  object  stop being counted for a purpose your organisation counts unless
          you object, from the next report; --undo reverses it

Options
  --api-base-url <url>          ingest host (default ${DEFAULT_API_BASE_URL})
  --local [port]                shorthand for the local dev server (default port 4477)
  --tool-installation-id <id>   reuse an existing pairing instead of creating one
  --token <eventWriteToken>     reuse an existing token (stored 0600, never printed)
  --no-pair                     install without pairing: local features on, nothing sent
  --event-log [path|off]        keep every event in a local JSONL file (default ~/.ascenda/events.jsonl).
                                On by default when not paired; machine-wide, shared by every agent
                                (--no-pairing is accepted too)
  --no-repo-keys                leave the repository and branch keys off every event. On by default: a GitHub
                                repository gets a key and, off its default branch, a branch key, so a pull
                                request can be matched to a session. They are digests anyone who guesses the
                                names can reproduce. Machine-wide. --repo-keys turns them back on
  --no-hook-refresh             stop the installed hooks bringing their own registration up to date once a day
                                (see "Hook updates" in docs/INSTALL.md). Machine-wide. --hook-refresh turns it back on
  --scope user|project          where hooks are registered (default user: every project)
  --project-dir <path>          project root for --scope project (default cwd)
  --capture-quota               keep Claude Code's 5-hour and 7-day usage numbers on this machine, so a usage-limit
                                hold uses the real reset time. Wraps your status line, and keeps its output
                                unchanged. User scope only. --no-capture-quota puts your own status line back
  --dry-run                     print what would change, write nothing
  -h, --help
`;

export async function runSetup(argv: string[]): Promise<number> {
  let options: Options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }

  if (options.action === "help") {
    console.log(USAGE);
    return 0;
  }
  if (options.action === "status") return await printStatus(options);
  if (options.action === "uninstall") return uninstall(options);
  if (options.action === "remove-hooks") return removeHooks(options);

  const apiBaseUrl = (options.apiBaseUrl ?? readCredentials()?.apiBaseUrl ?? DEFAULT_API_BASE_URL).replace(/\/$/, "");

  const ui = terminalStyle();
  const row = (tone: Tone, label: string, value: string) => console.log(`  ${ui.mark(tone)} ${label.padEnd(12)} ${value}`);
  const detail = (label: string, value: string) => console.log(ui.dim(`    ${label.padEnd(12)} ${value}`));

  console.log(`${ui.bold("Ascenda setup")} ${ui.dim(`· Claude Code · ${apiBaseUrl}`)}`);

  // Before pairing, not after: pairing is where the consent is given, and a
  // statement printed underneath a completed pairing is a notification rather
  // than a disclosure.
  //
  // A run that will not pair still prints it, because someone choosing to
  // stay local is entitled to know what pairing would cost. But it goes at
  // the end, under "pairing is optional": printed first, its "what this
  // sends" read as what had just been installed, and the install that
  // followed read as a degraded one.
  if (options.pair) console.log(`\n${renderSetupDisclosure({ sends: SENDS, displayName: "Claude Code" })}\n`);
  else console.log("");

  const identity = await resolveIdentity(apiBaseUrl, options);
  const unpaired = identity.pairing === "local-only";
  // Asked for, as against tried and failed. The first is a finished install;
  // the second is a pairing that did not happen and has to say so.
  const chosenLocal = unpaired && !options.pair;

  const binary = installBinary(options.dryRun);
  const node = options.dryRun || process.platform === "win32" ? undefined : resolveHookNode();
  if (node?.problem) row("bad", "hook binary", `${tidyHome(binary)}, but ${node.problem}. ${node.remedy}`);
  else row("ok", "hook binary", `${tidyHome(binary)}${node?.version ? ui.dim(` (Node ${node.version})`) : ""}`);

  if (!options.dryRun) {
    const now = new Date().toISOString();
    writeCredentials({
      apiBaseUrl,
      toolInstallationId: identity.toolInstallationId,
      // No fabricated `pairedAt` on an install that has no pairing, and no
      // token file either. The id is the whole record, and it is what `pair`
      // picks up.
      ...(unpaired ? { localOnly: true, installedAt: now } : { pairedAt: now })
    });
    if (options.eventLog !== undefined) writeEventLogSetting(options.eventLog);
    if (options.repoKeys !== undefined) writeRepoKeysSetting(options.repoKeys);
    if (options.hookRefresh !== undefined) writeHookRefreshSetting(options.hookRefresh);
  }

  if (isHomeProject(options)) {
    detail("scope", "user (a project install in the home folder only loads when Claude Code starts there)");
    options.scope = "user";
  }
  const settingsFile = settingsPath(options);
  const before = ourHookSets(readSettingsFile(settingsFile));
  const written = writeSettings(settingsFile, binary, options.dryRun);
  if (written === null) return 1;
  // The version stamp a later refresh compares against. See hookRefresh.ts in tool-kit.
  if (!options.dryRun) recordHookRegistration(CLAUDE_CODE_TOOL, { settingsFile, scope: options.scope, hookSet: HOOK_SET, events: HOOK_EVENTS });
  const reach = options.scope === "user" ? "every project" : "this project only";
  row("ok", "hooks", `${tidyHome(settingsFile)} ${ui.dim(`(${HOOK_EVENTS.length} events, ${reach}${written ? "" : ", already current"})`)}`);
  if (options.captureQuota !== undefined) {
    if (options.scope !== "user") {
      row("warn", "quota", "needs user scope; the status line is left alone");
    } else {
      const outcome = options.captureQuota
        ? wrapStatusLine(settingsFile, binary, options.dryRun)
        : unwrapStatusLine(settingsFile, options.dryRun);
      if (outcome === null) return 1;
      row("ok", "quota", `${outcome}${options.dryRun ? ui.dim(" (dry run)") : ""}`);
    }
  }
  const changes = describeHookSetChanges(hookSetChanges(before, HOOK_EVENTS), HOOK_SET);
  if (changes) detail("", changes);
  // Other Claude profile folders (`~/.claude-work` and the like) are read by
  // a Claude Code started with CLAUDE_CONFIG_DIR pointing at them, which this
  // run's environment may not say. User scope covers each one it can find.
  if (options.scope === "user") {
    for (const profileDir of extraClaudeProfileDirs()) {
      const profileSettings = path.join(profileDir, "settings.json");
      if (path.resolve(profileSettings) === path.resolve(settingsFile)) continue;
      const profileWritten = writeSettings(profileSettings, binary, options.dryRun);
      if (profileWritten === null) {
        row("warn", "hooks", `${tidyHome(profileSettings)} could not be updated`);
        continue;
      }
      if (!options.dryRun) recordHookRegistration(CLAUDE_CODE_TOOL, { settingsFile: profileSettings, scope: "user", hookSet: HOOK_SET, events: HOOK_EVENTS });
      row("ok", "hooks", `${tidyHome(profileSettings)} ${ui.dim(`(extra profile${profileWritten ? "" : ", already current"})`)}`);
    }
  }
  // Both scopes fire. An install in the other one means every event runs
  // twice and every count doubles, and an older install there may name a
  // binary this run just replaced. Our entries are told apart from anyone
  // else's by the marker, so they are moved rather than reported: this run's
  // file keeps them, the other loses them, and its other hooks are untouched.
  const otherFiles = new Set([
    settingsPath({ ...options, scope: options.scope === "user" ? "project" : "user" }),
    // The home folder's project file, where a project-scope setup run from
    // `~` used to put them.
    homeProjectSettingsPath()
  ]);
  otherFiles.delete(settingsFile);
  for (const otherFile of otherFiles) {
    if (ourHookSets(readSettingsFile(otherFile)).size === 0) continue;
    if (options.dryRun) {
      row("info", "moved", `would remove the copy in ${tidyHome(otherFile)}, so each event runs once`);
    } else if (removeOurHooks(otherFile)) {
      forgetHookRegistration(CLAUDE_CODE_TOOL, otherFile);
      row("ok", "moved", `removed the copy in ${tidyHome(otherFile)}, so each event runs once ${ui.dim("(backup beside it)")}`);
    } else {
      row("warn", "note", `${tidyHome(otherFile)} registers these hooks too, so each event runs twice.`);
      detail("", "Remove the ascenda-claude-hook entries from one of the two files.");
    }
  }

  const overlap = options.dryRun ? undefined : setupPluginOverlap(options.projectDir);
  if (overlap) {
    row("warn", "plugin", `the ${overlap.plugin.name} plugin registers these hooks too.`);
    detail("", "While its hooks run, setup's copy stands down, so each event is sent once.");
    detail("", `To use only the plugin: ${REMOVE_HOOKS_COMMAND}`);
  }

  if (chosenLocal) {
    row("info", "pairing", `none, as asked ${ui.dim("(--no-pair)")}`);
  } else if (unpaired) {
    row("warn", "pairing", `not paired: ${identity.reason}`);
    if (identity.hint) detail("", identity.hint);
  } else {
    row("ok", "pairing", `${identity.toolInstallationId}${ui.dim(identity.pairing === "new" ? " (new)" : " (existing)")}`);
  }
  if (unpaired) detail("installation", `${identity.toolInstallationId} (kept, so pairing later attaches to it)`);
  detail("credentials", tidyHome(credentialsFilePath()));
  // Read back after writing, so the row shows what a hook will do.
  const eventLog = resolveEventLog({ localOnly: unpaired });
  if (eventLog.path) row("ok", "events", `${tidyHome(eventLog.path)} ${ui.dim("(on this machine only)")}`);
  else if (options.eventLog !== undefined) row("info", "events", "off");

  if (options.dryRun) {
    console.log("\nDry run. Nothing was written.");
    return 0;
  }

  // Which half is live, spelled out, and in the right key. A failed pairing
  // that reads like a success is how someone comes to believe they paired;
  // a chosen local install that reads like a failure is how someone new
  // decides the install broke. The screen saver needs no pairing at all.
  const self = selfCommand();
  const next = (label: string, value: string) => console.log(`  ${ui.bold(label.padEnd(6))} ${value}`);
  console.log("");
  if (chosenLocal) {
    console.log(`${ui.mark("ok")} ${ui.bold("Ready.")} The screen saver and Ascenda Flow's live view work now.`);
    console.log("  They run on this machine and need no account or pairing.");
    if (eventLog.path) console.log(`  Every event is also written to ${tidyHome(eventLog.path)}, for you or any tool to read.`);
  } else if (unpaired) {
    console.log(`${ui.mark("warn")} ${ui.bold("Installed, not paired.")} The screen saver and the live view work now.`);
    console.log(`  Your sessions won't reach Ascenda's servers until pairing completes.`);
  } else {
    console.log(`${ui.mark("ok")} ${ui.bold("Done.")} Paired, and the hooks are installed.`);
  }
  console.log("");
  next("Next", `${restartLine(options)} Then type ${ui.cyan("/hooks")}: Ascenda's are under ${options.scope === "user" ? "User" : "Local"}.`);
  next("Check", ui.cyan(`${self} doctor`));
  if (unpaired) next(chosenLocal ? "Pair" : "Retry", `${ui.cyan(`${self} pair`)}${chosenLocal ? ui.dim("  (optional)") : ""}`);

  if (chosenLocal) {
    console.log("");
    console.log(ui.dim("  Pairing sends the details below to Ascenda's servers, under the account you"));
    console.log(ui.dim("  confirm the code with, in Ascenda Flow or at me.ascendaflow.com."));
    console.log(ui.dim("  Until you pair, nothing leaves this machine."));
    console.log("");
    console.log(ui.dim(renderSetupDisclosure({ sends: SENDS, displayName: "Claude Code" }).split("\n").map((line) => `  ${line}`).join("\n")));
  }
  return 0;
}


// ------------------------------------------------------------------ args ---

function parseArgs(argv: string[]): Options {
  // User scope by default. The hooks drive surfaces that belong to the whole
  // machine (the screen saver, the desktop app's gauges), so registering them
  // in one project's file left every other project dark. And the common case
  // made it worse: setup run from the home folder wrote
  // ~/.claude/settings.local.json, which Claude Code reads only when it is
  // started in the home folder itself.
  const options: Options = {
    scope: "user",
    projectDir: process.env.CLAUDE_PROJECT_DIR ?? process.cwd(),
    dryRun: false,
    pair: true,
    action: "install"
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      const value = argv[++i];
      if (value === undefined) throw new Error(`${arg} needs a value`);
      return value;
    };
    switch (arg) {
      case "setup":
      case "install":
        options.action = "install";
        break;
      case "status":
        options.action = "status";
        break;
      case "uninstall":
        options.action = "uninstall";
        break;
      case "remove-hooks":
        options.action = "remove-hooks";
        break;
      case "--api-base-url":
        options.apiBaseUrl = next();
        break;
      case "--local": {
        // Optional positional port, so `--local` and `--local 5000` both work.
        const peek = argv[i + 1];
        const port = peek && /^\d+$/.test(peek) ? argv[++i] : "4477";
        options.apiBaseUrl = `http://localhost:${port}`;
        break;
      }
      case "--tool-installation-id":
        options.toolInstallationId = next();
        break;
      case "--token":
        options.token = next();
        break;
      case "--scope": {
        const value = next();
        if (value !== "project" && value !== "user") throw new Error(`--scope must be project or user, got ${value}`);
        options.scope = value;
        break;
      }
      case "--project-dir":
        options.projectDir = path.resolve(next());
        break;
      case "--event-log": {
        const { value, consumed } = parseEventLogFlag(argv, i);
        options.eventLog = value;
        i += consumed;
        break;
      }
      case "--repo-keys":
        options.repoKeys = true;
        break;
      case "--no-repo-keys":
        options.repoKeys = false;
        break;
      case "--capture-quota":
        options.captureQuota = true;
        break;
      case "--hook-refresh":
        options.hookRefresh = true;
        break;
      case "--no-hook-refresh":
        options.hookRefresh = false;
        break;
      case "--no-capture-quota":
        options.captureQuota = false;
        break;
      case "--no-pair":
      // `--no-pairing` is the spelling the CLI agents' setup landed under
      // first, and the one their README still showed for a day. Both parse
      // everywhere, so a person who read either page gets the install rather
      // than "unknown argument".
      case "--no-pairing":
        options.pair = false;
        break;
      case "--dry-run":
        options.dryRun = true;
        break;
      case "-h":
      case "--help":
        options.action = "help";
        break;
      default:
        throw new Error(`unknown argument: ${arg}\n\n${USAGE}`);
    }
  }
  return options;
}

/**
 * The home folder's `.claude/settings.local.json` is a project file for the
 * project at `~`, not a user file: it loads only when Claude Code is started
 * in the home folder. A project-scope install there looks right in `/hooks`
 * from `~` and is missing everywhere else, so it is treated as user scope.
 */
function isHomeProject(options: Options): boolean {
  return options.scope === "project" && path.resolve(options.projectDir) === path.resolve(os.homedir());
}

// -------------------------------------------------------------- identity ---

/**
 * What the install turned out to be.
 *
 * `local-only` is a finished install with the delivery half dormant: the hook
 * binary, the hook registration and an installation id, and no token. It is
 * reached either on request (`--no-pair`) or because pairing could not
 * complete, and `reason` records which — the summary prints it, because a
 * degrade nobody is told about is how someone comes to believe they paired.
 */
type Identity = {
  toolInstallationId: string;
  pairing: "new" | "existing" | "local-only";
  /** Why there is no pairing. Present on `local-only` only. */
  reason?: string;
  /** Extra advice for this particular reason, when there is any. */
  hint?: string;
};

/**
 * Reuse an existing pairing when one is already on the machine, otherwise
 * create one. The local dev server auto-confirms; a real backend needs the
 * pairing confirmed, on its web page or with the 6-digit code in the Ascenda
 * app, so we print both and poll.
 *
 * Nothing here fails the install. A backend that cannot be reached, a code
 * nobody confirms, an expired session: each leaves a local-only install
 * rather than an empty one. The hooks' local half needs no pairing at all —
 * the session prompts and the live socket signal run before any of this is
 * consulted — so the person who has not paired yet is precisely the person
 * refusing to install would strand.
 */
async function resolveIdentity(apiBaseUrl: string, options: Options): Promise<Identity> {
  const existingId = options.toolInstallationId ?? readCredentials()?.toolInstallationId;

  if (existingId && options.token) {
    if (!options.dryRun) persistEventWriteToken(defaultTokenFilePath(existingId), options.token);
    return { toolInstallationId: existingId, pairing: "existing" };
  }
  if (existingId && readTokenFile(defaultTokenFilePath(existingId))) {
    return { toolInstallationId: existingId, pairing: "existing" };
  }

  // Minted before pairing is attempted, and recorded either way. `pair` reads
  // the same field, so finishing later attaches to this id instead of minting
  // a second one — which is what would leave the registered hooks naming an
  // installation nothing will ever pair.
  const toolInstallationId = existingId
    ?? (options.dryRun ? `${ASCENDA_TOOL_TYPE}:<minted at run time>` : `${ASCENDA_TOOL_TYPE}:${crypto.randomUUID()}`);

  if (!options.pair) {
    return { toolInstallationId, pairing: "local-only", reason: "asked not to pair (--no-pair)" };
  }
  if (options.dryRun) {
    return { toolInstallationId, pairing: "existing" };
  }

  let attempt: PairingAttempt;
  try {
    // The pairing carries the tool's name and nothing else about this
    // machine. A hostname often holds a person's first name, and the
    // installation id already tells two installs of one tool apart.
    attempt = await createPairingAttempt(apiBaseUrl, toolInstallationId, ASCENDA_TOOL_TYPE, "Claude Code");
  } catch (error) {
    return {
      toolInstallationId,
      pairing: "local-only",
      reason: `could not reach ${apiBaseUrl} (${error instanceof Error ? error.message : String(error)})`,
      hint: "for a local dev server use --local, or name your backend with --api-base-url"
    };
  }

  if (attempt.refusal) console.log(`\n  ${attempt.refusal} Pairing without the study.`);
  const outcome = await pollForToken(apiBaseUrl, attempt);
  if ("reason" in outcome) return { toolInstallationId, pairing: "local-only", reason: outcome.reason };

  persistEventWriteToken(defaultTokenFilePath(toolInstallationId), outcome.token);
  return { toolInstallationId, pairing: "new" };
}

/** The token, or why the wait ended without one. */
type PairingOutcome = { token: string } | { reason: string };

/** Polls that may fail in a row before the wait is abandoned. */
const POLL_ERROR_TOLERANCE = 3;

async function pollForToken(apiBaseUrl: string, attempt: PairingAttempt): Promise<PairingOutcome> {
  const { session } = attempt;
  const deadline = Math.min(Date.parse(session.expiresAt) || Date.now() + 300_000, Date.now() + 300_000);
  let failures = 0;
  let studyJoin: PairingStatusResponse["studyJoin"];
  const finish = (pairing: "paired" | "cancelled" | "expired" | "gave_up") => writePairingJoinOutcome(pairingJoinOutcome(attempt, pairing, studyJoin));

  // The link goes out before the first poll. Printed after a pending poll,
  // a confirm that lands between create and that poll (a browser already on
  // the page, or the app) skipped it, and the person never saw what they
  // had confirmed.
  console.log("");
  for (const line of pairingAttemptLines(attempt)) console.log(`  ${line}`);
  console.log("  Waiting...");

  while (Date.now() < deadline) {
    // A dropped wifi link mid-wait used to throw straight out of setup, past
    // the binary and the hook registration, leaving nothing installed. A few
    // failed polls are a blip; a run of them is the network, and either way
    // the install still finishes.
    let status;
    try {
      status = await getPairingStatus(apiBaseUrl, session.pairingSessionId);
      failures = 0;
    } catch (error) {
      if (++failures >= POLL_ERROR_TOLERANCE) {
        finish("gave_up");
        return { reason: `lost contact while waiting (${error instanceof Error ? error.message : String(error)})` };
      }
      await new Promise((resolve) => setTimeout(resolve, 2000));
      continue;
    }
    studyJoin = status.studyJoin ?? studyJoin;
    // Contract: the token is returned once, on the first paired poll.
    if (status.status === "paired" && status.eventWriteToken) {
      studyJoin = await settleStudyJoin(apiBaseUrl, session.pairingSessionId, studyJoin);
      finish("paired");
      return { token: status.eventWriteToken };
    }
    if (status.status === "expired" || status.status === "cancelled") {
      finish(status.status);
      return { reason: `pairing ${status.status}` };
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }

  finish("gave_up");
  return { reason: "no confirmation within 5 minutes" };
}

function tidyHome(file: string): string {
  const home = os.homedir();
  return file.startsWith(`${home}/`) ? `~${file.slice(home.length)}` : file;
}

function restartLine(options: Options): string {
  return options.scope === "user"
    ? "Restart Claude Code to load the hooks."
    : "Restart Claude Code in this project to load the hooks.";
}

// ---------------------------------------------------------------- binary ---

/**
 * Copy the running bundle to ~/.ascenda/bin, with the launcher that runs it.
 * `npx` caches its download in a temp directory that is not stable across
 * runs, so hooks must not point at it.
 *
 * The launcher is what the hook commands name; see launcher.ts for why a
 * shell script stands between Claude Code and Node. It is seeded with the
 * Node running this setup, and finds another on its own if that one goes.
 *
 * Windows has no `/bin/sh`, so it keeps the earlier shape: the bundle at the
 * command's path, run by the Node that ran setup.
 */
function installBinary(dryRun: boolean): string {
  return installHookRunner({
    ...LAUNCHER_OPTIONS,
    dryRun,
    onKeptNewer: (installed, incoming) =>
      console.log(`Kept the installed hook bundle (${installed}) rather than replace it with this older ${incoming}. Run setup from the newer version to change it.`)
  });
}

// -------------------------------------------------------------- settings ---

/**
 * User scope follows `$CLAUDE_CONFIG_DIR` (see `claudeConfigDir`); a
 * project's file is always in the project.
 */
function settingsPath(options: Options): string {
  return options.scope === "user"
    ? path.join(claudeConfigDir(), "settings.json")
    : path.join(options.projectDir, ".claude", "settings.local.json");
}

/** The project file for a session started in the home folder. */
function homeProjectSettingsPath(): string {
  return path.join(os.homedir(), ".claude", "settings.local.json");
}

type HookEntry = { type: string; command: string; timeout?: number };
type HookGroup = { matcher?: string; hooks: HookEntry[] };
type Settings = { hooks?: Record<string, HookGroup[]> } & Record<string, unknown>;

/**
 * Merge our hooks into the settings file, preserving everything else. Returns
 * true when the file changed, false when it was already current, null on error.
 */
export function writeSettings(settingsFile: string, binary: string, dryRun: boolean, events: readonly string[] = HOOK_EVENTS): boolean | null {
  let settings: Settings = {};
  const exists = fs.existsSync(settingsFile);

  if (exists) {
    const raw = fs.readFileSync(settingsFile, "utf8").trim();
    if (raw) {
      try {
        settings = JSON.parse(raw) as Settings;
      } catch {
        // Never overwrite a file we cannot understand — it is the user's
        // Claude Code configuration, not ours.
        console.error(`\n${settingsFile} is not valid JSON. Fix or move it, then run setup again.`);
        return null;
      }
    }
  }

  const command = hookCommand(binary);
  const hooks = { ...(settings.hooks ?? {}) };

  for (const event of events) {
    hooks[event] = placeOurEntry(hooks[event] ?? [], { type: "command", command: `${command} ${event}${hookSetArgument(HOOK_SET)}`, timeout: HOOK_TIMEOUT_SECONDS });
  }

  const updated: Settings = { ...settings, hooks };
  const serialised = `${JSON.stringify(updated, null, 2)}\n`;
  if (exists && fs.readFileSync(settingsFile, "utf8") === serialised) return false;

  if (dryRun) {
    console.log(`\n--- ${settingsFile} (dry run) ---\n${serialised}`);
    return true;
  }

  // Backed up before the first change: hook registration is the
  // highest-blast-radius thing this command does.
  replaceSettingsFile(settingsFile, serialised);
  return true;
}

/**
 * The launcher alone: it finds Node itself (launcher.ts). Naming Node here
 * pinned the exact version that ran setup, and a version manager removes
 * that path long before anyone thinks to re-run setup.
 *
 * Windows keeps the pinned interpreter, having no launcher.
 */
function hookCommand(binary: string): string {
  return hookRunnerCommand(binary);
}

/**
 * Takes our entries out of one settings file, keeping everything else.
 * Returns false when the file could not be read or written.
 */
function removeOurHooks(settingsFile: string): boolean {
  try {
    const settings = JSON.parse(fs.readFileSync(settingsFile, "utf8")) as Settings;
    const hooks = { ...(settings.hooks ?? {}) };
    for (const event of Object.keys(hooks)) {
      const kept = withoutOurEntries(hooks[event]);
      if (kept.length) hooks[event] = kept;
      else delete hooks[event];
    }
    const updated: Settings = { ...settings, hooks };
    if (!Object.keys(hooks).length) delete updated.hooks;
    replaceSettingsFile(settingsFile, `${JSON.stringify(updated, null, 2)}\n`);
    return true;
  } catch {
    return false;
  }
}

function isOurEntry(entry: HookEntry | undefined): boolean {
  return typeof entry?.command === "string" && entry.command.includes(HOOK_MARKER);
}

/** True when any hook in the group is ours. */
function isOurs(group: HookGroup): boolean {
  return (group.hooks ?? []).some(isOurEntry);
}

/**
 * One event's groups with our hooks taken out and everyone else's left where
 * they were. Another tool can add its own hook to a group we wrote, so a
 * group is dropped only when ours were all it held.
 */
function withoutOurEntries(groups: HookGroup[]): HookGroup[] {
  const kept: HookGroup[] = [];
  for (const group of groups) {
    if (!isOurs(group)) {
      kept.push(group);
      continue;
    }
    const others = (group.hooks ?? []).filter((entry) => !isOurEntry(entry));
    if (others.length) kept.push({ ...group, hooks: others });
  }
  return kept;
}

/**
 * One event's groups with exactly one hook of ours, `wanted`. When the first
 * group carrying ours has no matcher, ours is replaced where it stands: a
 * group another tool has added to stays one group, and an install that is
 * current reads as current. Otherwise ours are taken out and `wanted` goes
 * on the end in a group of its own.
 */
function placeOurEntry(groups: HookGroup[], wanted: HookEntry): HookGroup[] {
  let placed = false;
  const result: HookGroup[] = [];
  for (const group of groups) {
    if (!isOurs(group)) {
      result.push(group);
      continue;
    }
    const matchesAll = group.matcher === undefined || group.matcher === "";
    const next: HookEntry[] = [];
    for (const entry of group.hooks ?? []) {
      if (!isOurEntry(entry)) next.push(entry);
      else if (!placed && matchesAll) {
        next.push(wanted);
        placed = true;
      }
    }
    if (next.length) result.push({ ...group, hooks: next });
  }
  return placed ? result : [...result, { hooks: [wanted] }];
}

/**
 * Hook commands that look like ours but do not run the installed binary: an
 * abandoned wrapper script, an earlier install, or a binary that has moved.
 * Claude Code swallows hook failures, so such an entry quietly spawns a failing
 * process on every event — `setup` cannot remove it (it is indistinguishable
 * from a hook the user wrote), so `status` has to name it.
 */
export function findStaleHookCommands(settings: Settings, binary: string): string[] {
  const stale = new Set<string>();
  for (const groups of Object.values(settings.hooks ?? {})) {
    for (const group of groups ?? []) {
      for (const entry of group.hooks ?? []) {
        const command = entry?.command;
        if (typeof command !== "string") continue;
        if (!/ascenda/i.test(command) || command.includes(binary)) continue;
        stale.add(command);
      }
    }
  }
  return [...stale];
}

// --------------------------------------------------------------- lifecycle ---

/** A settings file, or an empty one when it is missing or unparseable. */
function readSettingsFile(settingsFile: string): Settings {
  try {
    return JSON.parse(fs.readFileSync(settingsFile, "utf8")) as Settings;
  } catch {
    return {};
  }
}

/** Each event with one of our hooks, mapped to the hook set its command names. */
export function ourHookSets(settings: Settings): Map<string, number> {
  const sets = new Map<string, number>();
  for (const [event, groups] of Object.entries(settings.hooks ?? {})) {
    for (const group of groups ?? []) {
      for (const entry of group.hooks ?? []) {
        if (!isOurEntry(entry)) continue;
        const set = hookSetOfCommand(entry.command);
        sets.set(event, Math.min(set, sets.get(event) ?? set));
      }
    }
  }
  return sets;
}

/** Reads a settings file and counts our hooks in it. Missing or unparseable reads as none. */
function countRegistered(settingsFile: string, binary: string): { settings: Settings; registered: number } {
  const settings = readSettingsFile(settingsFile);
  return { settings, registered: HOOK_EVENTS.filter((event) => (settings.hooks?.[event] ?? []).some(isOurs)).length };
}

/**
 * Where our hooks are registered, for `doctor`: the user file, the project
 * file for `projectDir`, and the home folder's project file, each with a
 * count. Only files that carry at least one of ours are listed.
 */
export function registrationSummary(projectDir: string): { file: string; scope: "user" | "project"; registered: number; homeProject: boolean }[] {
  const binary = hookBinPath();
  const files = new Map<string, "user" | "project">([
    [settingsPath({ scope: "user", projectDir } as Options), "user"],
    [settingsPath({ scope: "project", projectDir } as Options), "project"],
    [homeProjectSettingsPath(), "project"]
  ]);
  const found: { file: string; scope: "user" | "project"; registered: number; homeProject: boolean }[] = [];
  for (const [file, scope] of files) {
    const { registered } = countRegistered(file, binary);
    if (registered === 0) continue;
    found.push({ file, scope, registered, homeProject: path.resolve(file) === path.resolve(homeProjectSettingsPath()) });
  }
  return found;
}

/** Every settings file setup may have written for `projectDir`, under the active Claude config folder. */
function setupSettingsFiles(projectDir: string): string[] {
  return [
    settingsPath({ scope: "user", projectDir } as Options),
    settingsPath({ scope: "project", projectDir } as Options),
    homeProjectSettingsPath()
  ];
}

/**
 * setup's registrations that the enabled Ascenda plugin also makes, for
 * `doctor`, `status` and `setup`. See pluginOverlap.ts.
 */
export function setupPluginOverlap(projectDir: string): PluginOverlap | undefined {
  return pluginOverlap({
    projectDir,
    files: setupSettingsFiles(projectDir),
    registered: (file) => ourHookSets(readSettingsFile(file)).keys()
  });
}

// ---------------------------------------------------------------- refresh ---

/** The key this adapter's registrations are recorded under (hookRefresh.ts). */
export const CLAUDE_CODE_TOOL = "claude_code";

/**
 * What hookRefresh.ts needs to keep the registration in step with the
 * installed bundle: the reader and the merge `setup` itself uses. The
 * candidates are every file `setup` may have written, for installs from
 * before registrations were recorded.
 */
export function claudeRefreshAdapter(projectDir: string = process.env.CLAUDE_PROJECT_DIR ?? process.cwd()): HookRefreshAdapter {
  const user = settingsPath({ scope: "user", projectDir } as Options);
  const project = settingsPath({ scope: "project", projectDir } as Options);
  return {
    tool: CLAUDE_CODE_TOOL,
    events: HOOK_EVENTS,
    hookSet: HOOK_SET,
    registered: (settingsFile) => {
      const settings = readSettingsStrict(settingsFile);
      return settings ? ourHookSets(settings) : undefined;
    },
    // Parsed first, so writeSettings never reaches its message for a file it
    // can't read: a hook's stdout is Claude Code's to parse.
    reapply: (settingsFile, events) => (readSettingsStrict(settingsFile) ? writeSettings(settingsFile, hookBinPath(), false, events) : null),
    candidates: () => [
      { settingsFile: user, scope: "user" as const },
      ...extraClaudeProfileDirs().map((dir) => ({ settingsFile: path.join(dir, "settings.json"), scope: "user" as const })),
      { settingsFile: project, scope: "project" as const },
      { settingsFile: homeProjectSettingsPath(), scope: "project" as const }
    ]
  };
}

/**
 * The once-a-day check, for the hook path. Only the bundle `setup` installed
 * runs it: a plugin or npx run has its registration in the plugin's
 * `hooks.json`, and adding ours beside it would run every hook twice.
 * Never throws, never prints.
 */
export function refreshClaudeHooks(options: { script?: string } = {}): HookRefreshResult | undefined {
  try {
    if (!runsFromInstalledBundle(options.script) || process.env.CLAUDE_PLUGIN_ROOT) return undefined;
    return refreshHookRegistrations(claudeRefreshAdapter());
  } catch {
    return undefined;
  }
}

/** A settings file, or undefined when it's missing or isn't a JSON object. */
function readSettingsStrict(settingsFile: string): Settings | undefined {
  try {
    const parsed = JSON.parse(fs.readFileSync(settingsFile, "utf8")) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Settings : undefined;
  } catch {
    return undefined;
  }
}

/** How many events setup registers, for the summary above. */
export const REGISTERED_EVENT_COUNT = HOOK_EVENTS.length;

async function printStatus(options: Options): Promise<number> {
  const credentials = readCredentials();
  const settingsFile = settingsPath(options);
  const binary = hookBinPath();
  const tokenFile = credentials?.toolInstallationId ? defaultTokenFilePath(credentials.toolInstallationId) : undefined;
  const unpaired = localOnlyInstall(credentials);

  const here = countRegistered(settingsFile, binary);
  const settings = here.settings;
  const registered = here.registered;
  // `status` checks one scope — the same default `setup` writes to. A
  // machine set up in the other one used to report a flat `0/7 registered`,
  // which reads as "the install failed" rather than "you are looking in the
  // other place". Look in the other scope before saying nothing is there,
  // and name where it actually is.
  const otherScope: Options = { ...options, scope: options.scope === "user" ? "project" : "user" };
  const otherFile = settingsPath(otherScope);
  const elsewhere = registered === 0 && otherFile !== settingsFile
    ? countRegistered(otherFile, binary)
    : undefined;
  const stale = findStaleHookCommands(settings, binary);

  console.log(`version        ${describeCollectorVersion()}`);
  console.log(`api base url   ${credentials?.apiBaseUrl ?? "— not configured"}`);
  console.log(`pairing        ${describePairing(credentials, unpaired)}`);
  // The environment counts as a token here, the same way it does for a hook.
  // Reading only the file made `delivery` claim nothing could be sent on a
  // machine that was sending perfectly well from an exported token.
  const fileToken = Boolean(tokenFile && readTokenFile(tokenFile));
  const token = fileToken || Boolean(envOverride("ASCENDA_EVENT_WRITE_TOKEN"));
  console.log(`token          ${fileToken ? "present" : token ? "from ASCENDA_EVENT_WRITE_TOKEN (no file)" : unpaired ? "— none until this install is paired" : "— missing"}`);
  console.log(`delivery       ${token ? "active" : unpaired
    ? "inactive — nothing is sent, and nothing is queued for later"
    : "— no token for this pairing, so nothing can be sent"}`);
  console.log("local features active — the session prompts and the live socket signal need no pairing");
  console.log(`event log      ${describeEventLog(resolveEventLog({ localOnly: unpaired }), "npx @ascenda-one/claude-code-hooks setup")}`);
  console.log(`hook binary    ${fs.existsSync(binary) ? binary : "— not installed"}`);
  console.log(`latest         ${describeReleaseCheck({
    installed: installedBundleVersion(`${binary}.version`) ?? COLLECTOR_VERSION,
    setupCommand: "npx -y @ascenda-one/claude-code-hooks setup",
    localOnly: unpaired
  })}`);
  // Registered is not the same as runnable. Claude Code swallows a hook that
  // cannot start, so "13/13 registered" used to sit beside a machine where
  // no hook had ever run. Asked with a bare PATH, the way a Dock-launched
  // Claude Code would ask.
  const node = process.platform === "win32" ? undefined : resolveHookNode();
  if (node) {
    console.log(node.problem
      ? `node           — ${node.problem}. ${node.remedy}`
      : `node           ${node.node} (${node.version}, ${node.how === "recorded" ? "recorded at setup" : "found by the launcher"})`);
  }
  const last = readLastHook();
  console.log(last
    ? `last hook      ${last.event}, ${describeAge(Date.now() - Date.parse(last.at))}`
    : "last hook      — none has run yet. Start Claude Code (restart it if it was open during setup), then check /hooks");
  console.log(`hooks          ${registered}/${HOOK_EVENTS.length} registered in ${settingsFile}`);
  if (elsewhere && elsewhere.registered > 0) {
    console.log(`               ${elsewhere.registered}/${HOOK_EVENTS.length} found in ${otherFile} (--scope ${otherScope.scope})`);
  }
  const where = registered > 0 ? { settings, scope: options.scope } : elsewhere && elsewhere.registered > 0 ? { settings: elsewhere.settings, scope: otherScope.scope } : undefined;
  if (where) {
    const oldest = Math.min(...ourHookSets(where.settings).values());
    console.log(oldest < HOOK_SET
      ? `hook set       ${oldest}, this version registers ${HOOK_SET}. Upgrade: npx @ascenda-one/claude-code-hooks setup${where.scope === "user" ? " --scope user" : ""}`
      : `hook set       ${HOOK_SET} (current)`);
  }
  const refreshOff = hookRefreshOffReason();
  const lastRefresh = readLastHookRefresh(CLAUDE_CODE_TOOL);
  console.log(`hook refresh   ${refreshOff
    ? `off (${refreshOff})`
    : `on, once a day from the installed bundle${lastRefresh ? ` (last checked ${describeAge(Date.now() - Date.parse(lastRefresh.checkedAt))})` : " (not checked yet)"}`}`);

  const overlap = setupPluginOverlap(options.projectDir);
  if (overlap) {
    const [what, fix] = describePluginOverlap(overlap);
    console.log(`plugin         ${what}`);
    console.log(`               ${fix}`);
  }

  if (stale.length) {
    console.log(`stale hooks    ${stale.length} not pointing at the installed binary — each one fails silently per event:`);
    for (const command of stale) console.log(`               ${command}`);
    console.log(`               Remove them from ${settingsFile} by hand; setup cannot tell them from a hook you wrote.`);
  }

  // For the person at the keyboard only. Nothing here is fetched for an
  // install that isn't paired, and nothing from it reaches a hook or an agent.
  const tokenValue = unpaired ? undefined : (tokenFile ? readTokenFile(tokenFile) : undefined) ?? envOverride("ASCENDA_EVENT_WRITE_TOKEN") ?? undefined;
  const apiBaseUrl = (process.env.ASCENDA_API_BASE_URL ?? credentials?.apiBaseUrl ?? DEFAULT_API_BASE_URL).replace(/\/$/, "");
  const [initiativeLines, notices] = await Promise.all([
    initiativesStatusLines({ apiBaseUrl, eventWriteToken: tokenValue, pairCommand: `${selfCommand()} pair` }),
    studyNoticeStatus({ apiBaseUrl, eventWriteToken: tokenValue, commandPrefix: "npx @ascenda-one/claude-code-hooks" })
  ]);
  console.log("");
  for (const line of initiativeLines) console.log(line);
  for (const line of notices.lines) console.log(line);
  // Only a person at a terminal has been shown the notice; see `markShown`.
  if (process.stdout.isTTY) await notices.markShown();

  if (unpaired) {
    console.log("\nNot paired, which the screen saver and the live view don't need.");
    console.log(`To send your sessions to Ascenda's servers, so they appear in the app:  ${selfCommand()} pair`);
  }

  // User settings apply in every project, so hooks found there answer a
  // project-scope check and the install is not broken. The reverse does not
  // hold: one project's file says nothing about the machine, so a `--scope
  // user` check that finds only project hooks still reports them missing.
  const wired = registered === HOOK_EVENTS.length
    || (options.scope === "project" && elsewhere?.registered === HOOK_EVENTS.length);
  const healthy = credentials?.toolInstallationId && wired && fs.existsSync(binary) && !stale.length && !node?.problem && !overlap;
  return healthy ? 0 : 1;
}

/**
 * The pairing line. An installation with no pairing is a state this command
 * has to be able to describe as installed, because it is one: the hooks are
 * registered and the local half of them works.
 */
function describePairing(credentials: MachineCredentials | undefined, unpaired: boolean): string {
  if (!credentials?.toolInstallationId) return "— not paired";
  if (!unpaired) return credentials.toolInstallationId;
  const when = credentials.installedAt ? `, installed ${credentials.installedAt}` : "";
  return `${credentials.toolInstallationId} (not paired${when})`;
}

/** Removes our hook entries and the installed binary. Tokens are left alone: revocation is app-side. */
function uninstall(options: Options): number {
  // Read before the record goes: an install that was never paired has no
  // token to revoke, and saying otherwise sends someone looking in the app
  // for a tool that was never there.
  const unpaired = localOnlyInstall();
  const settingsFile = settingsPath(options);

  if (fs.existsSync(settingsFile)) {
    if (!removeOurHooks(settingsFile)) {
      console.error(`could not parse ${settingsFile} — remove the ascenda hook entries by hand`);
      return 1;
    }
    console.log(`hooks removed from ${settingsFile}`);
    forgetHookRegistration(CLAUDE_CODE_TOOL, settingsFile);
    if (unwrapStatusLine(settingsFile, false) === null) console.error(`could not restore your status line in ${settingsFile}`);
  }
  for (const file of [quotaSnapshotPath(), statuslineChainPath()]) fs.rmSync(file, { force: true });
  if (options.scope === "user") {
    for (const profileDir of extraClaudeProfileDirs()) {
      const profileSettings = path.join(profileDir, "settings.json");
      if (path.resolve(profileSettings) === path.resolve(settingsFile) || !fs.existsSync(profileSettings)) continue;
      if (removeOurHooks(profileSettings)) {
        forgetHookRegistration(CLAUDE_CODE_TOOL, profileSettings);
        console.log(`hooks removed from ${profileSettings}`);
      }
    }
  }

  for (const file of [hookBinPath(), hookBundlePath(), hookNodeRecordPath(), hookNoNodePath(), `${hookBinPath()}.version`]) {
    if (!fs.existsSync(file)) continue;
    fs.rmSync(file);
    if (file === hookBinPath() || file === hookBundlePath()) console.log(`removed ${file}`);
  }
  const credentialsFile = credentialsFilePath();
  if (fs.existsSync(credentialsFile)) {
    removeCredentials();
    console.log(fs.existsSync(credentialsFile)
      ? `cleared the Claude Code pairing from ${credentialsFile} (other tools' pairings kept)`
      : `removed ${credentialsFile}`);
  }
  console.log(unpaired
    ? "this install was never paired, so there is no token here and nothing to revoke"
    : `tokens left in ${path.join(ascendaHome(), "tokens")} — revoke in the Ascenda app to invalidate them`);
  return 0;
}

/**
 * Takes setup's hook entries out of Claude Code's settings and leaves the
 * rest: the pairing, the token, the installed bundle (the plugin's launcher
 * runs it until its own copy lands), the status line and anyone else's hooks.
 * `uninstall` is the wrong tool for a plugin user, because it also clears the
 * pairing the plugin's hooks send with.
 *
 * Every file setup may have written for this project, under the active
 * config folder. Another Claude profile folder is left alone unless the
 * plugin is enabled there too, because there setup's entries may be the
 * only ones.
 */
function removeHooks(options: Options): number {
  const files = setupSettingsFiles(options.projectDir);
  for (const profileDir of extraClaudeProfileDirs()) {
    if (enabledAscendaPlugin(options.projectDir, profileDir)) files.push(path.join(profileDir, "settings.json"));
  }
  const seen = new Set<string>();
  let removed = 0;
  let failed = false;
  for (const file of files) {
    const resolved = path.resolve(file);
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    const events = ourHookSets(readSettingsFile(file)).size;
    if (events === 0) continue;
    if (!removeOurHooks(file)) {
      console.error(`could not update ${tidyHome(file)}. Remove the ascenda-claude-hook entries by hand.`);
      failed = true;
      continue;
    }
    forgetHookRegistration(CLAUDE_CODE_TOOL, file);
    console.log(`removed setup's ${events} hook entries from ${tidyHome(file)} (backup beside it)`);
    removed++;
  }
  if (removed === 0 && !failed) console.log("setup's hooks aren't registered in Claude Code's settings here. Nothing to remove.");
  console.log("kept the pairing, the token and the installed bundle");
  if (!enabledAscendaPlugin(options.projectDir)) {
    console.log("The Ascenda plugin isn't enabled here, so nothing sends Claude Code's events now.");
    console.log("Install it with `claude plugin install ascenda@ascenda-one`, or run setup again to put these hooks back.");
  } else if (removed > 0) {
    console.log("The plugin's hooks send each event from now on. Restart Claude Code to load the change.");
  }
  return failed ? 1 : 0;
}

// ------------------------------------------------------------ status line ---

/**
 * What the wrapped `statusLine.command` runs: the launcher with `statusline`.
 * The marker is the same one the hooks carry, so `isOurStatusLine` can tell
 * ours from anyone else's.
 */
function statuslineCommand(binary: string): string {
  return `${hookCommand(binary)} statusline`;
}

function isOurStatusLine(setting: StatusLineSetting | undefined): boolean {
  return typeof setting?.command === "string" && setting.command.includes(HOOK_MARKER) && / statusline$/.test(setting.command);
}

function readStatusLineSettings(settingsFile: string): Settings | null {
  if (!fs.existsSync(settingsFile)) return {};
  const raw = fs.readFileSync(settingsFile, "utf8").trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Settings;
  } catch {
    console.error(`\n${settingsFile} is not valid JSON. Fix or move it, then run setup again.`);
    return null;
  }
}

/**
 * Points `statusLine.command` at our wrapper. The status line that was
 * there is saved to the chain file first, and the wrapper runs it, so the
 * bar looks as it did. Its other keys (`padding`, `refreshInterval`) stay on
 * the setting. The settings file's first-ever backup is kept beside it, as
 * for the hooks. A second run changes nothing, and never saves the wrapper
 * as the thing to wrap. Returns a line for the setup output, or null on
 * error.
 */
export function wrapStatusLine(settingsFile: string, binary: string, dryRun: boolean): string | null {
  const settings = readStatusLineSettings(settingsFile);
  if (settings === null) return null;
  const current = settings.statusLine && typeof settings.statusLine === "object" ? settings.statusLine as StatusLineSetting : undefined;
  if (isOurStatusLine(current)) return "status line already wrapped";

  const wrapped: StatusLineSetting = { ...(current ?? {}), type: "command", command: statuslineCommand(binary) };
  const had = typeof current?.command === "string";
  if (!dryRun) {
    if (had) {
      fs.mkdirSync(path.dirname(statuslineChainPath()), { recursive: true });
      fs.writeFileSync(statuslineChainPath(), `${JSON.stringify(current)}\n`, { mode: 0o600 });
    } else {
      fs.rmSync(statuslineChainPath(), { force: true });
    }
    replaceSettingsFile(settingsFile, `${JSON.stringify({ ...settings, statusLine: wrapped }, null, 2)}\n`);
  }
  return had
    ? `wrapped your status line, its output is passed through (backup ${tidyHome(`${settingsFile}.ascenda-backup`)})`
    : "added a status line that keeps the usage numbers and prints nothing";
}

/** Puts back the status line `wrapStatusLine` replaced, or removes ours when there was none. */
export function unwrapStatusLine(settingsFile: string, dryRun: boolean): string | null {
  if (!fs.existsSync(settingsFile)) return "no status line wrapper to remove";
  const settings = readStatusLineSettings(settingsFile);
  if (settings === null) return null;
  const current = settings.statusLine && typeof settings.statusLine === "object" ? settings.statusLine as StatusLineSetting : undefined;
  if (!isOurStatusLine(current)) return "no status line wrapper to remove";

  const original = readChain();
  const updated: Settings = { ...settings };
  if (original) updated.statusLine = original;
  else delete updated.statusLine;
  if (!dryRun) {
    replaceSettingsFile(settingsFile, `${JSON.stringify(updated, null, 2)}\n`);
    fs.rmSync(statuslineChainPath(), { force: true });
  }
  return original ? "put your own status line back" : "removed the wrapper, you had no status line";
}
