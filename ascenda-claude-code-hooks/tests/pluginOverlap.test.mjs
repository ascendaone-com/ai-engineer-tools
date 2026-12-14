import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// A machine where the Ascenda plugin and `setup` both register Claude Code's
// hooks. Each copy mints its own event id, so the backend keeps both and
// every count doubles. These tests run the built CLI and the bundle setup
// installs, against a throwaway home, and check:
//
// - doctor and status name the overlap and the command that fixes it, and
//   status exits non-zero;
// - remove-hooks takes setup's entries out and keeps the pairing, the bundle
//   and anyone else's hooks;
// - a hook started by setup's registration sends nothing while the enabled
//   plugin registers the same event and its hooks have run in the last day;
// - the plugin's own run sends, stamps that it ran, and says so once.

const here = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.resolve(here, "../dist/cli.js");
const PLUGIN_HOOKS = path.resolve(here, "../../ascenda-agent-skills/hooks/hooks.json");
const SAMPLE_EDIT = fs.readFileSync(path.resolve(here, "../examples/sample-post-tool-use-edit.json"), "utf8");
const DAY_MS = 24 * 60 * 60 * 1000;

function machine(name, { configDir } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `ascenda-overlap-${name.length}-`));
  const home = path.join(root, "home");
  const project = path.join(root, "project");
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(project, { recursive: true });
  const claudeDir = configDir ? path.join(root, configDir) : path.join(home, ".claude");
  const ascenda = path.join(home, ".ascenda");
  return {
    root,
    home,
    project,
    claudeDir,
    env: {
      HOME: home,
      ASCENDA_HOME: ascenda,
      ASCENDA_TOOL_INSTALLATION_ID: "",
      ASCENDA_EVENT_WRITE_TOKEN: "",
      CLAUDE_PROJECT_DIR: project,
      ASCENDA_EVENT_LOG_FILE: path.join(ascenda, "events.jsonl"),
      ...(configDir ? { CLAUDE_CONFIG_DIR: claudeDir } : {})
    },
    userSettings: () => path.join(claudeDir, "settings.json"),
    bundle: () => path.join(ascenda, "bin", "ascenda-claude-hook.mjs"),
    credentials: () => path.join(ascenda, "credentials.json"),
    eventLog: () => path.join(ascenda, "events.jsonl"),
    seenStamp: () => path.join(ascenda, "state", "claude_code-plugin-hook.json"),
    cleanup: () => fs.rmSync(root, { recursive: true, force: true })
  };
}

function cleanEnv(extra) {
  const env = { ...process.env, ...extra };
  for (const key of ["CLAUDE_PLUGIN_ROOT", ...(extra.CLAUDE_CONFIG_DIR ? [] : ["CLAUDE_CONFIG_DIR"])]) {
    if (!(key in extra)) delete env[key];
  }
  return env;
}

function run(m, args, { env = {}, input = "" } = {}) {
  return spawnSync("node", [CLI, ...args], { encoding: "utf8", timeout: 30_000, input, cwd: m.project, env: cleanEnv({ ...m.env, ...env }) });
}

/** A hook as Claude Code starts it: the installed bundle, a payload on stdin. */
function hook(m, event, { env = {}, input = SAMPLE_EDIT } = {}) {
  return spawnSync("node", [m.bundle(), event, "--hook-set", "4"], { encoding: "utf8", timeout: 30_000, input, cwd: m.project, env: cleanEnv({ ...m.env, ...env }) });
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

/** Installs the plugin the way Claude Code records it: installed_plugins.json, the cached copy, and enabledPlugins. */
function installPlugin(m, { enabled = true, name = "ascenda@ascenda-one" } = {}) {
  const installPath = path.join(m.claudeDir, "plugins", "cache", "ascenda-one", "ascenda", "0.3.1");
  fs.mkdirSync(path.join(installPath, "hooks"), { recursive: true });
  fs.copyFileSync(PLUGIN_HOOKS, path.join(installPath, "hooks", "hooks.json"));
  writeJson(path.join(m.claudeDir, "plugins", "installed_plugins.json"), {
    version: 2,
    plugins: { [name]: [{ scope: "user", installPath, version: "0.3.1", installedAt: "2026-12-01T00:00:00.000Z" }] }
  });
  const settings = fs.existsSync(m.userSettings()) ? readJson(m.userSettings()) : {};
  writeJson(m.userSettings(), { ...settings, enabledPlugins: { ...(settings.enabledPlugins ?? {}), [name]: enabled } });
  return installPath;
}

function stampSeen(m, at) {
  writeJson(m.seenStamp(), { at: at.toISOString() });
}

function eventLines(m) {
  return fs.existsSync(m.eventLog()) ? fs.readFileSync(m.eventLog(), "utf8").split("\n").filter(Boolean).length : 0;
}

function setupNoPair(m) {
  const result = run(m, ["setup", "--no-pair", "--scope", "user", "--project-dir", m.project]);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  return result;
}

function ourEntries(settings) {
  return Object.values(settings.hooks ?? {}).flat().flatMap((group) => group.hooks).filter((entry) => entry.command.includes("ascenda-claude-hook"));
}

test("status and doctor name the overlap and the command that fixes it", () => {
  const m = machine("overlap-status");
  try {
    setupNoPair(m);
    const before = run(m, ["status"]);
    assert.doesNotMatch(before.stdout, /remove-hooks/, "no plugin, no overlap line");

    installPlugin(m);
    const status = run(m, ["status"]);
    assert.notEqual(status.status, 0, "status fails while both register the hooks");
    assert.match(status.stdout, /both the ascenda@ascenda-one plugin and setup register these hooks/);
    assert.match(status.stdout, /\(15 events\)/);
    assert.match(status.stdout, /npx @ascenda-one\/claude-code-hooks remove-hooks/);

    const doctor = run(m, ["doctor"]);
    assert.match(doctor.stdout, /Registered twice/);
    assert.match(doctor.stdout, /remove-hooks/);
  } finally {
    m.cleanup();
  }
});

test("a disabled plugin is not an overlap, and a project's setting overrides the user's", () => {
  const m = machine("overlap-disabled");
  try {
    setupNoPair(m);
    installPlugin(m, { enabled: false });
    assert.doesNotMatch(run(m, ["status"]).stdout, /remove-hooks/);

    installPlugin(m, { enabled: true });
    writeJson(path.join(m.project, ".claude", "settings.local.json"), { enabledPlugins: { "ascenda@ascenda-one": false } });
    assert.doesNotMatch(run(m, ["status"]).stdout, /remove-hooks/, "the project's local file turned it off");
  } finally {
    m.cleanup();
  }
});

test("CLAUDE_CONFIG_DIR is where the plugin and the settings are read from", () => {
  const m = machine("overlap-config-dir", { configDir: "profile" });
  try {
    setupNoPair(m);
    assert.ok(fs.existsSync(m.userSettings()), "setup wrote into CLAUDE_CONFIG_DIR");
    installPlugin(m);
    const status = run(m, ["status"]);
    assert.notEqual(status.status, 0);
    assert.match(status.stdout, /remove-hooks/);
    // The default folder holds nothing of either.
    assert.equal(fs.existsSync(path.join(m.home, ".claude", "settings.json")), false);
  } finally {
    m.cleanup();
  }
});

test("remove-hooks takes setup's entries out and keeps the pairing, the bundle and other hooks", () => {
  const m = machine("remove-hooks");
  try {
    setupNoPair(m);
    installPlugin(m);
    const settings = readJson(m.userSettings());
    settings.hooks.Stop.push({ hooks: [{ type: "command", command: "echo someone-else" }] });
    writeJson(m.userSettings(), settings);
    const credentials = fs.readFileSync(m.credentials(), "utf8");

    const result = run(m, ["remove-hooks"]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /removed setup's 15 hook entries/);
    assert.match(result.stdout, /kept the pairing/);

    const after = readJson(m.userSettings());
    assert.deepEqual(ourEntries(after), []);
    assert.deepEqual(after.hooks.Stop, [{ hooks: [{ type: "command", command: "echo someone-else" }] }]);
    assert.deepEqual(after.enabledPlugins, { "ascenda@ascenda-one": true });
    assert.equal(fs.readFileSync(m.credentials(), "utf8"), credentials, "pairing untouched");
    assert.ok(fs.existsSync(m.bundle()), "the bundle stays for the plugin's first-run fallback");

    const status = run(m, ["status"]);
    assert.doesNotMatch(status.stdout, /remove-hooks/);
    assert.equal(run(m, ["remove-hooks"]).stdout.includes("Nothing to remove"), true);
  } finally {
    m.cleanup();
  }
});

test("remove-hooks without the plugin says nothing sends now", () => {
  const m = machine("remove-hooks-alone");
  try {
    setupNoPair(m);
    const result = run(m, ["remove-hooks"]);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /isn't enabled here, so nothing sends/);
  } finally {
    m.cleanup();
  }
});

test("setup's hook stands down while the plugin registers the event and has run today", () => {
  const m = machine("stand-down");
  try {
    setupNoPair(m);
    installPlugin(m);
    assert.equal(eventLines(m), 0);

    // The plugin has never run here: setup's copy may be the only one working.
    assert.equal(hook(m, "PostToolUse").status, 0);
    const first = eventLines(m);
    assert.ok(first > 0, "sends while there's no sign the plugin's hooks run");

    stampSeen(m, new Date(Date.now() - 2 * DAY_MS));
    hook(m, "PostToolUse");
    const second = eventLines(m);
    assert.ok(second > first, "a stamp older than a day doesn't count");

    stampSeen(m, new Date());
    hook(m, "PostToolUse");
    assert.equal(eventLines(m), second, "stood down: nothing logged");

    // The plugin disabled: setup's copy is the only one again.
    installPlugin(m, { enabled: false });
    hook(m, "PostToolUse");
    assert.ok(eventLines(m) > second);
  } finally {
    m.cleanup();
  }
});

test("an event the plugin doesn't register still goes through setup's copy", () => {
  const m = machine("stand-down-partial");
  try {
    setupNoPair(m);
    const installPath = installPlugin(m);
    const hooksFile = path.join(installPath, "hooks", "hooks.json");
    const pluginHooks = readJson(hooksFile);
    delete pluginHooks.hooks.PostToolUse;
    writeJson(hooksFile, pluginHooks);
    stampSeen(m, new Date());

    hook(m, "PostToolUse");
    assert.ok(eventLines(m) > 0);
  } finally {
    m.cleanup();
  }
});

test("the plugin's run sends, stamps that it ran, and notes the overlap once", () => {
  const m = machine("plugin-run");
  try {
    setupNoPair(m);
    const installPath = installPlugin(m);
    const env = { CLAUDE_PLUGIN_ROOT: installPath };

    // The plugin's launcher can import setup's bundle before its first sync.
    hook(m, "PostToolUse", { env });
    assert.ok(eventLines(m) > 0, "a plugin run is never stood down");
    assert.ok(fs.existsSync(m.seenStamp()), "and it stamps that the plugin's hooks run here");

    const start = JSON.stringify({ hook_event_name: "SessionStart", session_id: "s-1", source: "startup" });
    const first = hook(m, "SessionStart", { env, input: start });
    assert.match(first.stdout, /registered twice on this machine/);
    assert.match(first.stdout, /remove-hooks/);
    const again = hook(m, "SessionStart", { env, input: start });
    assert.doesNotMatch(again.stdout, /registered twice/, "once only");
  } finally {
    m.cleanup();
  }
});

test("setup warns when the plugin already registers the hooks", () => {
  const m = machine("setup-warns");
  try {
    installPlugin(m);
    const result = setupNoPair(m);
    assert.match(result.stdout, /plugin registers these hooks too/);
    assert.match(result.stdout, /remove-hooks/);
  } finally {
    m.cleanup();
  }
});
