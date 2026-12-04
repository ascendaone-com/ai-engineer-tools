import * as fs from "node:fs";
import * as path from "node:path";
import * as readline from "node:readline";
import { colourEnabled, defaultTokenFilePath, liveBusSocketCandidates, readReady, readTokenFile } from "@ascenda-one/tool-kit";
import type { ReadyInstallationHealth, ReadyPhase, ReadyPoll, ReadyRead } from "@ascenda-one/tool-kit";
import { envOverride, localOnlyInstall } from "./config.js";
import { claudeConfigDir, readCredentials } from "./paths.js";

/**
 * `watch`: one line in a terminal saying how long until this person's running
 * agents are done, read from their Ascenda account every few seconds.
 *
 * A display client and nothing more. The server words the line and the short
 * figure; this file picks a colour for the phase, sets the terminal title,
 * rings the bell on two transitions and says when the read can't be had.
 */

const DEFAULT_API_BASE_URL = "https://api.ascenda.one";
const PACKAGE_COMMAND = "npx @ascenda-one/claude-code-hooks";
export const POLL_INTERVAL_MS = 5_000;
export const MAX_BACKOFF_MS = 60_000;

// ------------------------------------------------------------------ text ---

const ESC = "\u001b";
const BEL = "\u0007";

export type Paint = { colour: boolean };

function sgr(on: boolean, open: string, text: string): string {
  return on ? `${ESC}[${open}m${text}${ESC}[0m` : text;
}

/**
 * Marks that carry the phase without colour, all in the WGL4 set so conhost's
 * default fonts draw them.
 */
const PHASE_MARK: Record<ReadyPhase, string> = { off: "○", running: "●", near: "●", called: "▲" };
const PHASE_SGR: Record<ReadyPhase, string> = { off: "2", running: "36", near: "32", called: "1;33" };

/** Shown for `off`, where the server sends an empty line: nothing is running, so there is no estimate to word. */
export const NOTHING_RUNNING = "No agents running.";

/** The main line for a read: the phase's mark and the server's sentence, coloured by phase. */
export function phaseLine(read: ReadyRead, paint: Paint): string {
  const text = read.line.trim() || (read.phase === "off" ? NOTHING_RUNNING : "");
  return sgr(paint.colour, PHASE_SGR[read.phase], `${PHASE_MARK[read.phase]} ${text}`.trimEnd());
}

/** What the terminal title says for a read: the short figure, or a word when the server sends none. */
export function titleText(read: ReadyRead): string {
  if (read.short.trim()) return read.short.trim();
  if (read.phase === "called") return "waiting on you";
  if (read.phase === "off") return "ready";
  return "running";
}

/** OSC 0 sets the window and tab title on every terminal this supports. Control characters are stripped. */
export function oscTitle(text: string): string {
  return `${ESC}]0;${text.replace(/[\u0000-\u001f\u007f]/g, "")}${BEL}`;
}

/**
 * Whether a change of phase rings the bell: once when everything is done
 * (anything to `off`), once when an agent starts waiting on you (anything to
 * `called`). The first read rings nothing; you've just looked.
 */
export function shouldRing(previous: ReadyPhase | undefined, next: ReadyPhase): boolean {
  if (previous === undefined || previous === next) return false;
  return next === "off" || next === "called";
}

const CLI_AGENT_PACKAGES: [RegExp, string][] = [
  [/codex/i, "@ascenda-one/codex-hooks"],
  [/cursor/i, "@ascenda-one/cursor-hooks"],
  [/gemini/i, "@ascenda-one/gemini-hooks"],
  [/copilot/i, "@ascenda-one/copilot-hooks"],
  [/windsurf/i, "@ascenda-one/windsurf-hooks"]
];

/** The command that updates one installation's collector, when there is one to run. */
export function setupCommandFor(installation: Pick<ReadyInstallationHealth, "toolType" | "displayName">): string | undefined {
  if (installation.toolType === "claude_code") return "npx -y @ascenda-one/claude-code-hooks setup";
  const name = installation.displayName ?? "";
  const match = CLI_AGENT_PACKAGES.find(([pattern]) => pattern.test(name));
  return match ? `npx -y ${match[1]} setup` : undefined;
}

function nameOf(installation: Pick<ReadyInstallationHealth, "toolType" | "displayName">): string {
  if (installation.displayName?.trim()) return installation.displayName.trim();
  return installation.toolType === "claude_code" ? "Claude Code" : "One agent";
}

export type LocalHealth = { hooksRegistered: boolean };

/**
 * The amber line, or nothing when all is well. One problem at a time, the one
 * you can fix from here first: this machine's hooks, then a collector too old
 * to report every way a turn ends, then nothing heard at all.
 */
export function healthText(read: ReadyRead, local: LocalHealth): string | undefined {
  if (!local.hooksRegistered) {
    return "Claude Code's hooks aren't registered on this machine, so its agents won't show here. Fix: npx -y @ascenda-one/claude-code-hooks setup";
  }
  const old = read.health.installations.find((installation) => installation.haltedTurns === "too_old");
  if (old) {
    const command = setupCommandFor(old);
    const name = nameOf(old);
    return command
      ? `${name} is too old to report a turn that stops early. Update it: ${command}`
      : `${name} is too old to report a turn that stops early. Update it to the latest version.`;
  }
  if (read.health.collectorTooOld) {
    return "A collector is too old to report a turn that stops early. Update it: npx -y @ascenda-one/claude-code-hooks setup";
  }
  if (read.health.quiet) {
    return "Nothing heard from any of your installations in two weekdays. Check one with: npx @ascenda-one/claude-code-hooks doctor";
  }
  return undefined;
}

export function healthLine(read: ReadyRead, local: LocalHealth, paint: Paint): string | undefined {
  const text = healthText(read, local);
  return text === undefined ? undefined : sgr(paint.colour, "33", `! ${text}`);
}

/** Said in place of the estimate while the read fails. `retryInMs` is left out of plain output, which prints on change only. */
export function unreachableLine(reason: string, retryInMs: number | undefined, paint: Paint): string {
  const retry = retryInMs === undefined ? "" : ` Trying again in ${Math.round(retryInMs / 1000)}s.`;
  return sgr(paint.colour, "31", `✗ Can't reach Ascenda: ${reason}.${retry}`);
}

/** What ends the watch, worded for the person. */
export function endMessage(kind: "off" | "rejected" | "pro"): string {
  switch (kind) {
    case "off":
      return "Time to ready isn't switched on for your account yet.";
    case "rejected":
      return `Ascenda didn't accept this machine's pairing. Pair again, then rerun watch:\n  ${PACKAGE_COMMAND} pair`;
    case "pro":
      return "Time to ready needs Ascenda Flow Pro on this account.";
  }
}

/** The delay before the next poll: the interval, doubled per failure in a row, capped. */
export function nextDelay(failures: number, intervalMs = POLL_INTERVAL_MS, maxMs = MAX_BACKOFF_MS): number {
  if (failures <= 0) return intervalMs;
  return Math.min(maxMs, intervalMs * 2 ** failures);
}

// ---------------------------------------------------------------- screen ---

export type Output = { write(chunk: string): unknown; isTTY?: boolean; columns?: number };

/**
 * Draws a block of lines in place on a terminal, or prints changed blocks as
 * plain lines when output isn't one.
 */
export class Screen {
  private drawn = 0;
  private lastPlain = "";
  private title = false;

  constructor(private readonly out: Output, readonly tty: boolean) {}

  start(): void {
    if (!this.tty) return;
    // Hide the cursor, and push the title so it can be put back (where the terminal keeps a stack).
    this.out.write(`${ESC}[?25l${ESC}[22;0t`);
  }

  draw(lines: string[]): void {
    if (!this.tty) {
      const text = lines.join("\n");
      if (text !== this.lastPlain) this.out.write(`${text}\n`);
      this.lastPlain = text;
      return;
    }
    // Long lines wrap, so the next redraw goes back up by rows drawn, not lines.
    const width = this.out.columns || 80;
    const home = this.drawn > 1 ? `${ESC}[${this.drawn - 1}F` : "\r";
    const fitted = lines.map((line) => evenRows(line, width));
    this.out.write(`${home}${ESC}[0J${fitted.map((line) => line.text).join("\n")}`);
    this.drawn = fitted.reduce((rows, line) => rows + line.rows, 0);
  }

  setTitle(text: string): void {
    if (!this.tty) return;
    this.title = true;
    this.out.write(oscTitle(text));
  }

  bell(): void {
    if (this.tty) this.out.write(BEL);
  }

  /** Leaves the terminal as it was found: cursor shown, title back, prompt on a line of its own. */
  stop(): void {
    if (!this.tty) return;
    const below = this.drawn > 0 ? "\n" : "";
    // An empty title first, which terminals without a title stack read as "the default";
    // then the pop, which restores the original where there is a stack.
    const title = this.title ? `${oscTitle("")}${ESC}[23;0t` : "";
    this.out.write(`${below}${title}${ESC}[?25h`);
    this.drawn = 0;
  }
}

/**
 * The rows a line takes at `width`. A line that exactly fills its last row
 * gets a trailing space: terminals disagree on whether the cursor wraps there
 * before the next newline, and one more character makes them all agree.
 */
function evenRows(line: string, width: number): { text: string; rows: number } {
  const visible = [...line.replace(/\u001b\[[0-9;]*m/g, "")].length;
  const text = visible > 0 && visible % width === 0 ? `${line} ` : line;
  return { text, rows: Math.max(1, Math.ceil((visible + (text === line ? 0 : 1)) / width)) };
}

// ------------------------------------------------------------------ loop ---

export type WatchLoopOptions = {
  apiBaseUrl: string;
  token: string;
  out: Output;
  tty: boolean;
  colour: boolean;
  local: () => LocalHealth;
  signal?: AbortSignal;
  intervalMs?: number;
  maxBackoffMs?: number;
  /** Stop after this many polls. `--once` is 1; tests use small numbers. */
  maxPolls?: number;
  /** One poll. Defaults to the real read. */
  poll?: (etag: string | undefined, signal?: AbortSignal) => Promise<ReadyPoll>;
  /** Waits between polls. Defaults to a timer the signal cuts short. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
};

export type WatchLoopResult = { exitCode: number; end?: "off" | "rejected" | "pro" };

export async function watchLoop(options: WatchLoopOptions): Promise<WatchLoopResult> {
  const paint: Paint = { colour: options.colour };
  const screen = new Screen(options.out, options.tty);
  const interval = options.intervalMs ?? POLL_INTERVAL_MS;
  const maxBackoff = options.maxBackoffMs ?? MAX_BACKOFF_MS;
  const poll = options.poll ?? ((etag, signal) => readReady(options.apiBaseUrl, options.token, etag, signal));
  const sleep = options.sleep ?? abortableSleep;

  let etag: string | undefined;
  let last: ReadyRead | undefined;
  let failures = 0;
  let polls = 0;

  screen.start();
  try {
    while (!options.signal?.aborted && (options.maxPolls === undefined || polls < options.maxPolls)) {
      const result = await poll(etag, options.signal);
      polls += 1;
      if (options.signal?.aborted) break;

      if (result.kind === "off" || result.kind === "rejected" || result.kind === "pro") {
        screen.stop();
        options.out.write(`${endMessage(result.kind)}\n`);
        return { exitCode: 1, end: result.kind };
      }

      const lines: string[] = [];
      let title: string | undefined;
      let ring = false;
      if (result.kind === "failed") {
        failures += 1;
        const delay = nextDelay(failures, interval, maxBackoff);
        lines.push(unreachableLine(result.reason, options.tty ? delay : undefined, paint));
        title = "offline";
      } else {
        failures = 0;
        const previous = last?.phase;
        if (result.kind === "ok") {
          last = result.read;
          etag = result.etag ?? etag;
        }
        if (last) {
          lines.push(phaseLine(last, paint));
          const health = healthLine(last, options.local(), paint);
          if (health) lines.push(health);
          title = titleText(last);
          ring = shouldRing(previous, last.phase);
        }
      }
      // The line first, then the title and the bell, so a bell never sounds over the old line.
      if (lines.length) screen.draw(lines);
      if (title !== undefined) screen.setTitle(title);
      if (ring) screen.bell();

      if (options.maxPolls !== undefined && polls >= options.maxPolls) break;
      await sleep(nextDelay(failures, interval, maxBackoff), options.signal);
    }
  } finally {
    screen.stop();
  }
  return { exitCode: 0 };
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });
}

// --------------------------------------------------------------- command ---

/** This machine's pairing, read without writing anything. */
export type WatchPairing =
  | { kind: "paired"; apiBaseUrl: string; token: string }
  | { kind: "local-only"; apiBaseUrl: string }
  | { kind: "unpaired"; apiBaseUrl: string };

export function readWatchPairing(): WatchPairing {
  const credentials = readCredentials();
  const apiBaseUrl = (process.env.ASCENDA_API_BASE_URL ?? credentials?.apiBaseUrl ?? DEFAULT_API_BASE_URL).replace(/\/$/, "");
  if (localOnlyInstall(credentials)) return { kind: "local-only", apiBaseUrl };
  const tokenFile = process.env.ASCENDA_EVENT_WRITE_TOKEN_FILE
    ?? (credentials?.toolInstallationId ? defaultTokenFilePath(credentials.toolInstallationId) : undefined);
  const token = (tokenFile ? readTokenFile(tokenFile) : undefined) ?? envOverride("ASCENDA_EVENT_WRITE_TOKEN") ?? undefined;
  return token ? { kind: "paired", apiBaseUrl, token } : { kind: "unpaired", apiBaseUrl };
}

/**
 * Whether Claude Code's hooks are registered on this machine: in a settings
 * file `setup` writes, or through the Ascenda plugin, which registers its own.
 */
export async function hooksRegisteredHere(projectDir = process.cwd()): Promise<boolean> {
  const { registrationSummary } = await import("./setup.js");
  if (registrationSummary(projectDir).length > 0) return true;
  return ascendaPluginEnabled();
}

function ascendaPluginEnabled(): boolean {
  try {
    const settings = JSON.parse(fs.readFileSync(path.join(claudeConfigDir(), "settings.json"), "utf8")) as { enabledPlugins?: Record<string, unknown> };
    return Object.entries(settings.enabledPlugins ?? {}).some(([name, on]) => on === true && name.startsWith("ascenda@"));
  } catch {
    return false;
  }
}

/** Whether the Flow app looks to be listening on this Mac. A socket file is all there is to go on. */
function flowAppListening(): boolean {
  if (process.platform !== "darwin") return false;
  return liveBusSocketCandidates().some((candidate) => {
    try {
      return fs.statSync(candidate).isSocket();
    } catch {
      return false;
    }
  });
}

export const WHAT_WATCH_IS =
  "watch shows, in this terminal, roughly how long until all your running agents are done, and tells you when one is waiting on you. " +
  "It reads that from your Ascenda account, so this machine needs to be paired first.";

export const LOCAL_ONLY_NOTE =
  "This install is local-only, so nothing goes to Ascenda yet. Pairing sends your sessions' metadata to your account, and that's what watch reads.";

async function ask(question: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await new Promise((resolve) => rl.question(question, resolve));
  } finally {
    rl.close();
  }
}

export type RunWatchDeps = {
  /** The existing pairing flow (`pair`), which creates the account. */
  pair: () => Promise<void>;
};

export async function runWatch(argv: string[], deps: RunWatchDeps): Promise<number> {
  const once = argv.includes("--once");
  const tty = Boolean(process.stdout.isTTY) && !once;
  let pairing = readWatchPairing();

  if (pairing.kind !== "paired") {
    const lines = [WHAT_WATCH_IS];
    if (pairing.kind === "local-only") lines.push(LOCAL_ONLY_NOTE);
    console.log(lines.join("\n\n"));
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      console.log(`\nTo pair:  ${PACKAGE_COMMAND} pair`);
      return 1;
    }
    const answer = (await ask(pairing.kind === "local-only" ? "\nPair this machine now? [y/N] " : "\nPair this machine now? [Y/n] ")).trim().toLowerCase();
    const yes = answer === "y" || answer === "yes" || (answer === "" && pairing.kind === "unpaired");
    if (!yes) {
      console.log(`\nWhen you want it:  ${PACKAGE_COMMAND} pair`);
      return 0;
    }
    await deps.pair();
    pairing = readWatchPairing();
    if (pairing.kind !== "paired") return typeof process.exitCode === "number" && process.exitCode !== 0 ? process.exitCode : 1;
    console.log("");
  }

  if (flowAppListening()) console.log("The Flow app on this Mac shows this already. watch reads the same estimate from your account.\n");

  const controller = new AbortController();
  const stop = () => controller.abort();
  const signals: NodeJS.Signals[] = ["SIGINT", "SIGTERM", "SIGHUP"];
  for (const name of signals) process.on(name, stop);

  // The hooks check reads a few files; once a minute is plenty.
  let checkedAt = 0;
  let local: LocalHealth = { hooksRegistered: true };
  const refreshLocal = async () => {
    if (Date.now() - checkedAt < 60_000) return;
    checkedAt = Date.now();
    local = { hooksRegistered: await hooksRegisteredHere() };
  };
  await refreshLocal();

  const { token, apiBaseUrl } = pairing;
  try {
    const result = await watchLoop({
      apiBaseUrl,
      token,
      out: process.stdout,
      tty,
      colour: colourEnabled(process.stdout),
      local: () => local,
      signal: controller.signal,
      maxPolls: once ? 1 : undefined,
      poll: async (etag, signal) => {
        await refreshLocal();
        return readReady(apiBaseUrl, token, etag, signal);
      }
    });
    return result.exitCode;
  } finally {
    for (const name of signals) process.off(name, stop);
  }
}
