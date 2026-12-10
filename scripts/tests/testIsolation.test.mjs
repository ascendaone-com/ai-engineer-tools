import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// A test run must leave the machine it runs on alone. scripts/testIsolation.cjs
// is what holds that, and these tests hold it in place: one stands in for a
// developer's paired laptop and checks nothing lands there, the other fails
// when a workspace's test script stops loading the preload.

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const preload = path.join(repoRoot, "scripts", "testIsolation.cjs");
const toolKit = path.join(repoRoot, "packages", "tool-kit", "out", "index.js");

/** Every file under `root` with its contents, so two snapshots compare exactly. */
function snapshot(root) {
  const out = {};
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else out[path.relative(root, full)] = fs.readFileSync(full, "utf8");
    }
  };
  walk(root);
  return out;
}

test("a sender run under the preload writes nothing to the home it was started from", () => {
  // The machine as a developer has it: paired, the saved setting pointing the
  // event log into the home directory, and a shell profile that exports the
  // same path and the home override.
  const realHome = fs.mkdtempSync(path.join(os.tmpdir(), "ascenda-sentinel-home-"));
  const realAscenda = path.join(realHome, ".ascenda");
  const realLog = path.join(realAscenda, "events.jsonl");
  fs.mkdirSync(realAscenda);
  fs.writeFileSync(
    path.join(realAscenda, "credentials.json"),
    JSON.stringify({ apiBaseUrl: "http://127.0.0.1:9", toolInstallationId: "claude_code:real", eventLogPath: "~/.ascenda/events.jsonl" })
  );
  fs.writeFileSync(realLog, '{"real":"row"}\n');
  const before = snapshot(realHome);

  // What a test does: resolve where the log goes, the way an unpaired install
  // and a paired one both would, and write a fixture event there.
  const script = `
    const kit = require(${JSON.stringify(toolKit)});
    const paths = [kit.resolveEventLog().path, kit.resolveEventLog({ localOnly: true }).path];
    const payload = kit.buildEventPayload(
      { toolInstallationId: "claude_code:test-install", source: "claude_code" },
      { eventType: "ai_file_edit", severity: "low", metadata: { toolName: "Edit" } }
    );
    for (const file of paths) if (file) kit.appendEventLog(file, { loggedAt: new Date().toISOString(), delivery: "not_sent", payload });
    process.stdout.write(JSON.stringify({ paths, home: require("node:os").homedir(), ascendaHome: kit.ascendaHome(), credentials: kit.readMachineCredentials() ?? null }));
  `;
  const run = spawnSync(process.execPath, ["--require", preload, "-e", script], {
    encoding: "utf8",
    env: {
      ...process.env,
      HOME: realHome,
      USERPROFILE: realHome,
      ASCENDA_HOME: realAscenda,
      ASCENDA_EVENT_LOG_FILE: realLog,
      ASCENDA_TOOL_INSTALLATION_ID: "claude_code:real"
    }
  });
  assert.equal(run.status, 0, run.stderr);
  const seen = JSON.parse(run.stdout);

  assert.deepEqual(snapshot(realHome), before, "the home the run started from was written to");
  assert.equal(seen.credentials, null, "the run read the machine's saved credentials");
  assert.equal(seen.paths[0] ?? null, null, "a paired machine's log setting reached the run");

  // And the fixture went somewhere: a log that silently wrote nothing would
  // pass every assertion above.
  const inside = (file, dir) => !path.relative(fs.realpathSync(dir), fs.realpathSync(file)).startsWith("..");
  assert.ok(!inside(seen.home, realHome) && !inside(seen.ascendaHome, realHome));
  assert.ok(inside(seen.paths[1], seen.home), `${seen.paths[1]} is outside the throwaway home`);
  assert.match(fs.readFileSync(seen.paths[1], "utf8"), /claude_code:test-install/);
});

test("every workspace's test script loads the preload", () => {
  const root = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"));
  const dirs = root.workspaces.flatMap((pattern) =>
    pattern.endsWith("/*")
      ? fs.readdirSync(path.join(repoRoot, pattern.slice(0, -2))).map((name) => path.join(pattern.slice(0, -2), name))
      : [pattern]
  );

  const scripts = [{ where: "package.json (test:scripts)", dir: repoRoot, command: root.scripts["test:scripts"] }];
  for (const dir of dirs) {
    const manifest = path.join(repoRoot, dir, "package.json");
    if (!fs.existsSync(manifest)) continue;
    const command = JSON.parse(fs.readFileSync(manifest, "utf8")).scripts?.test;
    if (command) scripts.push({ where: `${dir}/package.json`, dir: path.join(repoRoot, dir), command });
  }
  assert.ok(scripts.length > 10, "found too few test scripts to be reading the workspaces");

  const missing = [];
  for (const { where, dir, command } of scripts) {
    if (!/\bnode\b[^&|;]*--test\b/.test(command)) continue;
    // Each `node --test` in the command needs it: a script can chain two.
    for (const invocation of command.split(/&&|\|\||;/).filter((part) => /--test\b/.test(part))) {
      const required = [...invocation.matchAll(/--require[= ](\S+)/g)].map((match) => path.resolve(dir, match[1]));
      const loads = required.some((file) => {
        if (file === preload) return true;
        // A suite's own preload counts when it requires the shared one.
        const source = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
        return [...source.matchAll(/require\("([^"]+)"\)/g)].some((match) => path.resolve(path.dirname(file), match[1]) === preload);
      });
      if (!loads) missing.push(`${where}: ${invocation.trim()}`);
    }
  }
  assert.deepEqual(missing, [], "add --require <path to>/scripts/testIsolation.cjs to these test scripts");
});
