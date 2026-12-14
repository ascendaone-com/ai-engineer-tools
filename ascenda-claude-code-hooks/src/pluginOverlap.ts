import * as fs from "node:fs";
import * as path from "node:path";
import { ascendaHome, runsFromInstalledBundle, writeAtomically } from "@ascenda-one/tool-kit";
import { claudeConfigDir } from "./paths.js";

/**
 * The Ascenda plugin and `setup` both register Claude Code's hooks. A machine
 * with both runs each event twice, and each run mints its own event id and
 * idempotency key, so the backend keeps both copies and every per-hour count
 * doubles. On one developer Mac on 14 Dec 2026, 438 of 584 events in a day
 * arrived twice.
 *
 * Two rules live here:
 *
 * - Detection (`pluginOverlap`), for `doctor`, `status`, `setup` and the
 *   plugin's one-time note: the settings files hold `setup`'s entries, and the
 *   plugin is installed and enabled and registers the same events.
 * - Prevention (`shouldStandDownForPlugin`): a hook started by `setup`'s
 *   registration exits before doing anything when the plugin registers the
 *   same event and its hooks have run here in the last day. The plugin's
 *   copy is the one kept, because it updates itself daily and `setup`'s
 *   bundle only moves when someone runs `setup` again.
 *
 * "Have run here" matters. The plugin's hooks start with `node` from the PATH
 * Claude Code was launched with, and the setup launcher finds a Node by
 * itself. On a machine where the plugin's hooks can't start, the settings
 * copy is the only one sending, and standing it down would make the machine
 * go quiet. The plugin's hooks stamp `pluginHookSeenPath()` each time they run,
 * so a stamp older than a day means the settings copy sends again. The cost
 * is at most one doubled event after a day without Claude Code, when both
 * copies start together before the stamp lands.
 *
 * File shapes, as Claude Code writes them under `$CLAUDE_CONFIG_DIR` (or
 * `~/.claude`):
 *
 * - `plugins/installed_plugins.json`: `{ "version": 2, "plugins": { "<name>@<marketplace>":
 *   [{ "scope": "user" | "project" | "local", "installPath": "...", "projectPath"?: "..." }] } }`
 * - `settings.json`: `enabledPlugins: { "<name>@<marketplace>": true | false }`. A
 *   project's `.claude/settings.json` and `.claude/settings.local.json` can set
 *   the same key, and the more local file wins.
 * - `<installPath>/hooks/hooks.json`: `{ "hooks": { "<Event>": [{ "hooks": [{ "command": "..." }] }] } }`.
 *
 * Any plugin named `ascenda@…` counts, so a fork's marketplace is covered,
 * and only the events whose command runs `claude-code-hooks` are counted as
 * registered by it.
 */

/** How long a plugin hook run counts as proof the plugin's hooks work here. */
export const PLUGIN_SEEN_MS = 24 * 60 * 60 * 1000;

/** The command that takes `setup`'s entries out and keeps everything else. */
export const REMOVE_HOOKS_COMMAND = "npx @ascenda-one/claude-code-hooks remove-hooks";

const PLUGIN_PREFIX = "ascenda@";
const PLUGIN_COMMAND_MARKER = "claude-code-hooks";

export type AscendaPlugin = {
  /** The key Claude Code knows it by, such as `ascenda@ascenda-one`. */
  name: string;
  installPath: string;
  /** Events the plugin's `hooks.json` sends to the hook bundle. */
  events: Set<string>;
};

/**
 * The Ascenda plugin, when it's installed for this project (user scope, or a
 * project or local install for `projectDir`) and enabled. Undefined otherwise,
 * or when any of the files can't be read.
 */
export function enabledAscendaPlugin(projectDir: string, configDir: string = claudeConfigDir()): AscendaPlugin | undefined {
  const installed = readJson(path.join(configDir, "plugins", "installed_plugins.json"));
  const plugins = isObject(installed) && isObject(installed.plugins) ? installed.plugins : undefined;
  if (!plugins) return undefined;
  for (const [name, entries] of Object.entries(plugins)) {
    if (!name.startsWith(PLUGIN_PREFIX) || !Array.isArray(entries)) continue;
    const entry = entries.find((candidate) => isObject(candidate) && typeof candidate.installPath === "string" && installedFor(candidate, projectDir));
    if (!entry || !pluginEnabled(name, projectDir, configDir)) continue;
    const installPath = entry.installPath as string;
    const events = pluginHookEvents(installPath);
    if (events.size > 0) return { name, installPath, events };
  }
  return undefined;
}

function installedFor(entry: Record<string, unknown>, projectDir: string): boolean {
  if (entry.scope === "user" || entry.scope === undefined) return true;
  return typeof entry.projectPath === "string" && path.resolve(entry.projectPath) === path.resolve(projectDir);
}

/** Local project settings, then shared project settings, then user settings: the first that names the plugin decides. */
function pluginEnabled(name: string, projectDir: string, configDir: string): boolean {
  const files = [
    path.join(projectDir, ".claude", "settings.local.json"),
    path.join(projectDir, ".claude", "settings.json"),
    path.join(configDir, "settings.json")
  ];
  for (const file of files) {
    const settings = readJson(file);
    const enabled = isObject(settings) && isObject(settings.enabledPlugins) ? settings.enabledPlugins[name] : undefined;
    if (typeof enabled === "boolean") return enabled;
  }
  return false;
}

function pluginHookEvents(installPath: string): Set<string> {
  const events = new Set<string>();
  const parsed = readJson(path.join(installPath, "hooks", "hooks.json"));
  const hooks = isObject(parsed) && isObject(parsed.hooks) ? parsed.hooks : undefined;
  for (const [event, groups] of Object.entries(hooks ?? {})) {
    if (!Array.isArray(groups)) continue;
    const ours = groups.some((group) => isObject(group) && Array.isArray(group.hooks)
      && group.hooks.some((entry) => isObject(entry) && typeof entry.command === "string" && entry.command.includes(PLUGIN_COMMAND_MARKER)));
    if (ours) events.add(event);
  }
  return events;
}

export type PluginOverlap = {
  plugin: AscendaPlugin;
  /** Settings files holding `setup`'s entries, each with the events both register. */
  files: { file: string; events: string[] }[];
};

/**
 * `setup`'s registrations that the enabled plugin duplicates. `registered`
 * reads one settings file's events (setup.ts's `ourHookSets`), and `files` is
 * every file to look in.
 */
export function pluginOverlap(options: {
  projectDir: string;
  files: readonly string[];
  registered: (file: string) => Iterable<string>;
  configDir?: string;
}): PluginOverlap | undefined {
  const plugin = enabledAscendaPlugin(options.projectDir, options.configDir);
  if (!plugin) return undefined;
  const files: PluginOverlap["files"] = [];
  const seen = new Set<string>();
  for (const file of options.files) {
    const resolved = path.resolve(file);
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    const events = [...options.registered(file)].filter((event) => plugin.events.has(event));
    if (events.length > 0) files.push({ file, events });
  }
  return files.length > 0 ? { plugin, files } : undefined;
}

/** Where the plugin's hooks stamp that they ran. */
export function pluginHookSeenPath(): string {
  return path.join(ascendaHome(), "state", "claude_code-plugin-hook.json");
}

/** Called by every hook the plugin starts. Never throws. */
export function stampPluginHookSeen(now = new Date()): void {
  try {
    const file = pluginHookSeenPath();
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    writeAtomically(file, `${JSON.stringify({ at: now.toISOString() })}\n`, 0o600);
  } catch {
    // Best effort: without the stamp the settings copy keeps sending.
  }
}

export function readPluginHookSeen(): Date | undefined {
  const parsed = readJson(pluginHookSeenPath());
  const at = isObject(parsed) && typeof parsed.at === "string" ? Date.parse(parsed.at) : NaN;
  return Number.isFinite(at) ? new Date(at) : undefined;
}

/**
 * True when this hook was started by `setup`'s registration (the installed
 * bundle, with no plugin root in the environment) and the enabled plugin
 * registers the same event and has run here in the last day. The caller
 * exits without reading, mapping or sending anything.
 *
 * The plugin's launcher can import the same installed bundle before its
 * first sync (`usableSetupBundle` in launch.mjs). Claude Code sets
 * CLAUDE_PLUGIN_ROOT for that run, so it's never stood down.
 */
export function shouldStandDownForPlugin(event: string, options: {
  env?: NodeJS.ProcessEnv;
  script?: string;
  now?: number;
  projectDir?: string;
} = {}): boolean {
  try {
    const env = options.env ?? process.env;
    if (env.CLAUDE_PLUGIN_ROOT) return false;
    if (!runsFromInstalledBundle(options.script)) return false;
    const seen = readPluginHookSeen();
    const now = options.now ?? Date.now();
    if (!seen || now - seen.getTime() > PLUGIN_SEEN_MS) return false;
    const projectDir = options.projectDir ?? env.CLAUDE_PROJECT_DIR ?? process.cwd();
    return enabledAscendaPlugin(projectDir)?.events.has(event) ?? false;
  } catch {
    return false;
  }
}

export function pluginOverlapNoticeStatePath(): string {
  return path.join(ascendaHome(), "state", "plugin-overlap-notice.json");
}

/**
 * The plugin's one-time note, for a machine whose `setup` bundle predates the
 * stand-down rule and so keeps sending. Shown at most once per machine;
 * `doctor` and `status` say it every time.
 */
export function pendingPluginOverlapNotice(overlap: PluginOverlap | undefined, file = pluginOverlapNoticeStatePath()): { text: string; markShown: () => void } | undefined {
  if (!overlap) return undefined;
  if (readJson(file) !== null) return undefined;
  return {
    text:
      "Ascenda note: Claude Code's hooks are registered twice on this machine, by the Ascenda plugin and by `setup`, " +
      `so some events reach Ascenda twice. Run \`${REMOVE_HOOKS_COMMAND}\` to drop setup's copy and keep the plugin and your pairing. ` +
      "This note appears once.",
    markShown: () => {
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
        writeAtomically(file, `${JSON.stringify({ shownAt: new Date().toISOString() })}\n`, 0o600);
      } catch {
        // Unwritable home: the note may come back. doctor says the same.
      }
    }
  };
}

/** One line for `doctor` and `status`. */
export function describePluginOverlap(overlap: PluginOverlap, tidy: (file: string) => string = (file) => file): string[] {
  const where = overlap.files.map(({ file, events }) => `${tidy(file)} (${events.length} events)`).join(", ");
  return [
    `both the ${overlap.plugin.name} plugin and setup register these hooks: ${where}. Each event can be sent twice.`,
    `Fix: ${REMOVE_HOOKS_COMMAND}   (removes setup's entries, keeps the plugin and your pairing)`
  ];
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
  } catch {
    return null;
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
