// Shared by the CLI hook adapters' capture tests (Codex, Cursor).
//
// Runs a built hook CLI against a throwaway git repository and a stub ingest
// endpoint, with per-call file capture on, and asserts two things:
//
// 1. The capture ran: a call record for the shell write, a between record for
//    the change made between calls, and a second call record. A test that
//    captured nothing would pass the second check vacuously.
// 2. Nothing it computed or read left: no path, line or repository digest, no
//    capture salt, and no clear file name, line or repository path appears in
//    anything sent, queued or logged.
//
// The adapters name their hooks, session field and working directory
// differently, so the fixture builds each payload.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { withIngest } from "./hookSessionWire.mjs";

const FILE_NAME = "zebra_quokka_module.ts";
const LINE = "export const pangolinThreshold = computeWombat(42);";

function git(cwd, ...args) {
  execFileSync("git", args, { cwd, stdio: "ignore" });
}

function makeRepo(root) {
  fs.mkdirSync(root, { recursive: true });
  git(root, "init", "-q");
  git(root, "config", "user.email", "test@example.com");
  git(root, "config", "user.name", "Test");
  fs.writeFileSync(path.join(root, "README.md"), "a repository for the capture test\n");
  git(root, "add", ".");
  git(root, "commit", "-qm", "init");
  return root;
}

function run(cli, args, env, input) {
  return new Promise((resolve, reject) => {
    const child = spawn("node", [cli, ...args], { env });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error(`${args[0]} timed out`)); }, 20_000);
    child.stdout.on("data", (c) => { stdout += c; });
    child.stderr.on("data", (c) => { stderr += c; });
    child.on("error", reject);
    child.on("close", (status) => { clearTimeout(timer); resolve({ status, stdout, stderr }); });
    child.stdin.end(input === undefined ? "" : JSON.stringify(input));
  });
}

function readRecords(captureDir) {
  if (!fs.existsSync(captureDir)) return [];
  return fs.readdirSync(captureDir).filter((f) => f.startsWith("calls-"))
    .flatMap((f) => fs.readFileSync(path.join(captureDir, f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)));
}

/**
 * @param {object} spec
 * @param {string} spec.cli        Path to the adapter's built cli.js.
 * @param {string} spec.binary     The binary name its `capture` usage prints.
 * @param {string} spec.toolType   The adapter's pairing tool type.
 * @param {string} spec.agent      The `agent` its records carry.
 * @param {string} spec.pre        Its before-tool hook name.
 * @param {string} spec.post       Its after-tool hook name.
 * @param {(repo: string, tool: string, callId: string, input: object) => object} spec.payload
 */
export function captureOffTheWire({ cli, binary, toolType, agent, pre, post, payload }) {
  test(`${agent}: with capture on, the calls are recorded and nothing captured reaches a payload`, async () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), `ascenda-${agent}-capture-`));
    // A distinctive folder name, so finding it anywhere means it leaked.
    const repo = makeRepo(path.join(base, "okapi-narwhal-workspace"));
    await withIngest(async (apiBaseUrl, received) => {
      const home = path.join(base, "home");
      fs.mkdirSync(home);
      const env = {
        ...process.env,
        HOME: home,
        ASCENDA_HOME: path.join(home, ".ascenda"),
        ASCENDA_API_BASE_URL: apiBaseUrl,
        ASCENDA_TOOL_INSTALLATION_ID: `${toolType}:capture-0000`,
        ASCENDA_EVENT_WRITE_TOKEN: "tok_test",
        ASCENDA_EVENT_WRITE_TOKEN_FILE: path.join(base, "token"),
        ASCENDA_OUTBOX_FILE: path.join(base, "outbox.jsonl"),
        ASCENDA_EVENT_LOG_FILE: path.join(base, "events.jsonl"),
        ASCENDA_HOOK_DELIVERY: "inline",
        ASCENDA_SESSION_ID: "",
        ASCENDA_DISABLE_UPDATE_CHECK: "true",
        ASCENDA_LIVE_BUS_SOCKET: path.join(base, "no-such.sock")
      };
      delete env.ASCENDA_CALL_CAPTURE;
      const captureDir = path.join(env.ASCENDA_HOME, "capture");

      // Off until it is turned on.
      await run(cli, [pre], env, payload(repo, "Shell", "c0", { command: "true" }));
      assert.equal(fs.existsSync(captureDir), false, "off by default: nothing written");

      const on = await run(cli, ["capture", "on"], env);
      assert.equal(on.status, 0, on.stderr);
      const usage = await run(cli, ["capture", "help"], env);
      assert.match(usage.stdout, new RegExp(`${binary} capture`));

      const shell = { command: "printf something > file" };
      assert.equal((await run(cli, [pre], env, payload(repo, "Shell", "c1", shell))).status, 0);
      fs.writeFileSync(path.join(repo, FILE_NAME), `${LINE}\n`);
      assert.equal((await run(cli, [post], env, payload(repo, "Shell", "c1", shell))).status, 0);

      fs.appendFileSync(path.join(repo, "README.md"), "written by hand between the calls\n");
      // Past the before-hook skip window, so this one snapshots.
      await new Promise((r) => setTimeout(r, 3_200));
      const edit = { file_path: path.join(repo, "README.md") };
      assert.equal((await run(cli, [pre], env, payload(repo, "Write", "c2", edit))).status, 0);
      fs.appendFileSync(path.join(repo, "README.md"), "written by the edit tool\n");
      assert.equal((await run(cli, [post], env, payload(repo, "Write", "c2", edit))).status, 0);

      const records = readRecords(captureDir);
      assert.deepEqual(records.map((r) => [r.kind, r.agent]), [["call", agent], ["between", agent], ["call", agent]]);
      assert.equal(records[0].files[0].w.length, 1, "the shell write is one line");

      const deadline = Date.now() + 10_000;
      while (received.length === 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
      assert.ok(received.length > 0, "the hooks sent events, so the wire was exercised");

      const wire = [
        JSON.stringify(received),
        fs.existsSync(env.ASCENDA_OUTBOX_FILE) ? fs.readFileSync(env.ASCENDA_OUTBOX_FILE, "utf8") : "",
        fs.existsSync(env.ASCENDA_EVENT_LOG_FILE) ? fs.readFileSync(env.ASCENDA_EVENT_LOG_FILE, "utf8") : ""
      ].join("\n");
      const values = new Set([fs.readFileSync(path.join(captureDir, "path-salt"), "utf8").trim()]);
      for (const r of records) {
        values.add(r.repo);
        values.add(r.common);
        for (const f of r.files) {
          values.add(f.p);
          for (const h of [...(f.w ?? []), ...(f.x ?? [])]) values.add(h);
        }
      }
      for (const value of values) assert.ok(!wire.includes(value), `a capture value (${value.slice(0, 6)}…) reached a payload`);
      for (const clear of [FILE_NAME, "pangolinThreshold", "written by hand", "written by the edit tool", "okapi-narwhal-workspace"]) {
        assert.ok(!wire.includes(clear), `${clear} reached a payload`);
      }

      const off = await run(cli, ["capture", "off"], env);
      assert.equal(off.status, 0);
      assert.equal(fs.existsSync(captureDir), false, "off deletes records and salt");
    });
  });
}
