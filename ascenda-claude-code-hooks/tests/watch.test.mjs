import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readReady } from "@ascenda-one/tool-kit";
import {
  NOTHING_RUNNING,
  Screen,
  endMessage,
  healthLine,
  healthText,
  nextDelay,
  oscTitle,
  phaseLine,
  setupCommandFor,
  shouldRing,
  titleText,
  watchLoop
} from "../dist/watch.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.resolve(HERE, "../dist/cli.js");
const SAMPLES = JSON.parse(fs.readFileSync(path.join(HERE, "fixtures/time-to-ready-response.samples.json"), "utf8"));
const ESC = "\u001b";
const BEL = "\u0007";
const COLOUR = { colour: true };
const PLAIN = { colour: false };
const ALL_WELL = { hooksRegistered: true };

// ------------------------------------------------------------ rendering ---

test("each phase draws the server's line with its own mark and colour", () => {
  const expected = { off: ["○", "2"], running: ["●", "36"], near: ["●", "32"], called: ["▲", "1;33"] };
  for (const [name, [mark, code]] of Object.entries(expected)) {
    const read = SAMPLES[name];
    const line = phaseLine(read, COLOUR);
    assert.ok(line.startsWith(`${ESC}[${code}m${mark} `), `${name}: ${JSON.stringify(line)}`);
    assert.ok(line.endsWith(`${ESC}[0m`));
    if (read.line) assert.ok(line.includes(read.line), name);
  }
});

test("NO_COLOR output has the marks and the words and no escape codes", () => {
  for (const name of ["off", "running", "near", "called"]) {
    const line = phaseLine(SAMPLES[name], PLAIN);
    assert.ok(!line.includes(ESC), name);
  }
  assert.equal(phaseLine(SAMPLES.running, PLAIN), `● ${SAMPLES.running.line}`);
  assert.equal(phaseLine(SAMPLES.called, PLAIN), `▲ ${SAMPLES.called.line}`);
});

test("off, which the server sends with no line, says nothing is running", () => {
  assert.equal(SAMPLES.off.line, "");
  assert.equal(phaseLine(SAMPLES.off, PLAIN), `○ ${NOTHING_RUNNING}`);
});

test("the title carries the short figure, and a word when there isn't one", () => {
  assert.equal(titleText(SAMPLES.running), "~13m");
  assert.equal(titleText(SAMPLES.near), "~2m");
  assert.equal(titleText(SAMPLES.called), "~5m");
  assert.equal(titleText(SAMPLES.calledAlone), "waiting on you");
  assert.equal(titleText(SAMPLES.off), "ready");
  assert.equal(oscTitle("~13m"), `${ESC}]0;~13m${BEL}`);
  assert.equal(oscTitle(`bad${ESC}]0;x${BEL}`), `${ESC}]0;bad]0;x${BEL}`, "control characters can't end the sequence early");
});

test("the bell rings when everything is done and when an agent starts waiting", () => {
  assert.equal(shouldRing(undefined, "called"), false, "the first read rings nothing");
  assert.equal(shouldRing(undefined, "off"), false);
  assert.equal(shouldRing("running", "off"), true);
  assert.equal(shouldRing("near", "off"), true);
  assert.equal(shouldRing("called", "off"), true);
  assert.equal(shouldRing("running", "called"), true);
  assert.equal(shouldRing("off", "called"), true);
  assert.equal(shouldRing("called", "called"), false, "once on entering, not every poll");
  assert.equal(shouldRing("off", "off"), false);
  assert.equal(shouldRing("running", "near"), false);
  assert.equal(shouldRing("off", "running"), false);
});

// --------------------------------------------------------------- health ---

test("no health line when all is well", () => {
  assert.equal(healthText(SAMPLES.running, ALL_WELL), undefined);
  assert.equal(healthLine(SAMPLES.running, ALL_WELL, COLOUR), undefined);
});

test("a collector too old to report halted turns names the agent and the exact setup command", () => {
  const text = healthText(SAMPLES.collectorTooOld, ALL_WELL);
  assert.equal(text, "Codex CLI is too old to report a turn that stops early. Update it: npx -y @ascenda-one/codex-hooks setup");
  assert.equal(healthLine(SAMPLES.collectorTooOld, ALL_WELL, COLOUR), `${ESC}[33m! ${text}${ESC}[0m`, "amber");
  assert.equal(healthLine(SAMPLES.collectorTooOld, ALL_WELL, PLAIN), `! ${text}`);
});

test("each collector's setup command", () => {
  assert.equal(setupCommandFor({ toolType: "claude_code", displayName: null }), "npx -y @ascenda-one/claude-code-hooks setup");
  assert.equal(setupCommandFor({ toolType: "cli_agent", displayName: "Gemini CLI" }), "npx -y @ascenda-one/gemini-hooks setup");
  assert.equal(setupCommandFor({ toolType: "cli_agent", displayName: "GitHub Copilot CLI" }), "npx -y @ascenda-one/copilot-hooks setup");
  assert.equal(setupCommandFor({ toolType: "cli_agent", displayName: "Cursor" }), "npx -y @ascenda-one/cursor-hooks setup");
  assert.equal(setupCommandFor({ toolType: "cli_agent", displayName: "Windsurf" }), "npx -y @ascenda-one/windsurf-hooks setup");
  assert.equal(setupCommandFor({ toolType: "vscode_extension", displayName: "VS Code" }), undefined);
});

test("quiet says nothing has been heard, and points at doctor", () => {
  assert.match(healthText(SAMPLES.quiet, ALL_WELL), /^Nothing heard from any of your installations in two weekdays\./);
});

test("hooks not registered on this machine comes first, with the command that fixes it", () => {
  const text = healthText(SAMPLES.collectorTooOld, { hooksRegistered: false });
  assert.match(text, /hooks aren't registered on this machine/);
  assert.ok(text.endsWith("npx -y @ascenda-one/claude-code-hooks setup"));
});

test("backoff doubles per failure and stops at a minute", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 9].map((n) => nextDelay(n)), [5000, 10000, 20000, 40000, 60000, 60000, 60000]);
});

// --------------------------------------------------------------- screen ---

function capture({ tty, columns = 200 } = {}) {
  const chunks = [];
  return { out: { write: (chunk) => chunks.push(chunk), isTTY: tty, columns }, chunks, text: () => chunks.join("") };
}

test("a terminal redraws the block in place, going back up by the rows a long line wrapped to", () => {
  const sink = capture({ tty: true, columns: 30 });
  const screen = new Screen(sink.out, true);
  screen.start();
  screen.draw(["one", "two"]);
  screen.draw([`${ESC}[33m${"x".repeat(70)}${ESC}[0m`, "y"]);
  screen.draw(["z".repeat(30)]);
  screen.draw(["w"]);
  screen.stop();
  const text = sink.text();
  assert.ok(text.startsWith(`${ESC}[?25l`), "cursor hidden");
  assert.ok(text.includes(`\r${ESC}[0Jone\ntwo`));
  assert.ok(text.includes(`${ESC}[1F${ESC}[0J${ESC}[33m${"x".repeat(70)}`), "nothing cut");
  assert.ok(text.includes(`${ESC}[3F${ESC}[0J${"z".repeat(30)} `), "70 columns took 3 rows, plus one; colour codes count as nothing");
  assert.ok(text.includes(`${ESC}[1F${ESC}[0Jw`), "a line that fills its row exactly gets a space, so it is 2 rows everywhere");
  assert.ok(text.endsWith(`${ESC}[?25h`), "cursor shown again");
});

// ---------------------------------------------------------- mock server ---

/** Serves `script` in order, one entry per request, repeating the last. An entry is [status, body?, headers?]. */
async function withServer(script, fn) {
  const requests = [];
  let index = 0;
  const server = http.createServer((req, res) => {
    requests.push({ url: req.url, auth: req.headers.authorization, ifNoneMatch: req.headers["if-none-match"] });
    const [status, body, headers = {}] = typeof script === "function" ? script(req) : script[Math.min(index++, script.length - 1)];
    res.writeHead(status, { "Content-Type": "application/json", ...headers });
    res.end(body === undefined ? "" : JSON.stringify(body));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base, requests);
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
}

/** A server that answers 304 when the client already holds the current ETag, like the real one. */
function etagServer(read, etag = '"abc123"') {
  return (req) => (req.headers["if-none-match"] === etag ? [304] : [200, read, { ETag: etag }]);
}

test("readReady sends the token and If-None-Match, and reads 200 and 304", async () => {
  await withServer(etagServer(SAMPLES.running), async (base, requests) => {
    const first = await readReady(base, "test-token");
    assert.equal(first.kind, "ok");
    assert.equal(first.etag, '"abc123"');
    assert.equal(first.read.line, SAMPLES.running.line);
    const second = await readReady(base, "test-token", first.etag);
    assert.deepEqual(second, { kind: "unchanged" });
    assert.equal(requests[0].url, "/v1/tool-installations/ready");
    assert.equal(requests[0].auth, "Bearer test-token");
    assert.equal(requests[0].ifNoneMatch, undefined);
    assert.equal(requests[1].ifNoneMatch, '"abc123"');
  });
});

test("readReady names 404, 401, 402, a server error and an unreadable reply", async () => {
  for (const [status, body, kind] of [[404, undefined, "off"], [401, undefined, "rejected"], [402, { error: "pro_entitlement_required" }, "pro"], [503, { error: "down" }, "failed"], [200, { phase: "soon" }, "failed"]]) {
    await withServer([[status, body]], async (base) => {
      assert.equal((await readReady(base, "t")).kind, kind, `HTTP ${status}`);
    });
  }
});

test("readReady says the server can't be reached when nothing is listening", async () => {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  await new Promise((resolve) => server.close(resolve));
  assert.deepEqual(await readReady(base, "t"), { kind: "failed", reason: "the server could not be reached" });
});

// ----------------------------------------------------------------- loop ---

const noSleep = (delays) => async (ms) => { delays.push(ms); };

test("a watch from running to waiting to done: redraws, titles, two bells, then the terminal put back", async () => {
  const script = [
    [200, SAMPLES.running, { ETag: '"r"' }],
    [304],
    [200, SAMPLES.called, { ETag: '"c"' }],
    [200, SAMPLES.off, { ETag: '"o"' }]
  ];
  await withServer(script, async (base, requests) => {
    const sink = capture({ tty: true });
    const delays = [];
    const result = await watchLoop({ apiBaseUrl: base, token: "t", out: sink.out, tty: true, colour: true, local: () => ALL_WELL, maxPolls: 4, sleep: noSleep(delays) });
    assert.equal(result.exitCode, 0);
    const text = sink.text();
    assert.equal(text.split(BEL).length - 1 - (text.match(/\u001b\]0;[^\u0007]*\u0007/g) ?? []).length, 2, "two bells besides the title terminators");
    assert.ok(text.includes(oscTitle("~13m")));
    assert.ok(text.includes(oscTitle("~5m")));
    assert.ok(text.includes(oscTitle("ready")));
    assert.ok(text.includes(SAMPLES.running.line));
    assert.ok(text.includes(SAMPLES.called.line));
    assert.ok(text.includes(NOTHING_RUNNING));
    assert.equal(requests[1].ifNoneMatch, '"r"', "the ETag goes back");
    assert.equal(requests[2].ifNoneMatch, '"r"', "a 304 keeps the ETag");
    assert.equal(requests[3].ifNoneMatch, '"c"');
    assert.deepEqual(delays, [5000, 5000, 5000]);
    assert.ok(text.endsWith(`\n${oscTitle("")}${ESC}[23;0t${ESC}[?25h`), "title cleared and popped, cursor shown");
  });
});

test("the bells on their own: called rings, staying called doesn't, off rings", async () => {
  const script = [[200, SAMPLES.running], [200, SAMPLES.called], [200, SAMPLES.called], [200, SAMPLES.near], [200, SAMPLES.off]];
  await withServer(script, async (base) => {
    const bells = [];
    const sink = { write: (chunk) => { if (chunk === BEL) bells.push(chunk); }, isTTY: true, columns: 200 };
    await watchLoop({ apiBaseUrl: base, token: "t", out: sink, tty: true, colour: false, local: () => ALL_WELL, maxPolls: 5, sleep: noSleep([]) });
    assert.equal(bells.length, 2);
  });
});

test("can't reach Ascenda: said in place, backed off, and recovered from without a crash", async () => {
  let calls = 0;
  const poll = async () => (++calls <= 3 ? { kind: "failed", reason: "the server could not be reached" } : { kind: "ok", read: SAMPLES.near });
  const sink = capture({ tty: true });
  const delays = [];
  const result = await watchLoop({ apiBaseUrl: "http://unused", token: "t", out: sink.out, tty: true, colour: false, local: () => ALL_WELL, maxPolls: 4, poll, sleep: noSleep(delays) });
  assert.equal(result.exitCode, 0);
  assert.deepEqual(delays, [10000, 20000, 40000]);
  const text = sink.text();
  assert.ok(text.includes("✗ Can't reach Ascenda: the server could not be reached. Trying again in 10s."));
  assert.ok(text.includes(oscTitle("offline")));
  assert.ok(text.includes(SAMPLES.near.line), "back to the estimate once it answers");
});

test("404 ends the watch saying the feature isn't on", async () => {
  await withServer([[404]], async (base) => {
    const sink = capture({ tty: true });
    const result = await watchLoop({ apiBaseUrl: base, token: "t", out: sink.out, tty: true, colour: true, local: () => ALL_WELL, sleep: noSleep([]) });
    assert.deepEqual(result, { exitCode: 1, end: "off" });
    assert.ok(sink.text().includes(endMessage("off")));
    assert.ok(sink.text().includes(`${ESC}[?25h`), "cursor restored before the message");
  });
});

test("401 ends the watch with the command to pair again", async () => {
  await withServer([[401]], async (base) => {
    const sink = capture({ tty: false });
    const result = await watchLoop({ apiBaseUrl: base, token: "t", out: sink.out, tty: false, colour: false, local: () => ALL_WELL, sleep: noSleep([]) });
    assert.deepEqual(result, { exitCode: 1, end: "rejected" });
    assert.match(sink.text(), /didn't accept this machine's pairing/);
    assert.match(sink.text(), /npx @ascenda-one\/claude-code-hooks pair/);
  });
});

test("not a terminal: plain lines, printed only when they change, no title, no bell", async () => {
  const script = [[200, SAMPLES.running], [200, SAMPLES.running], [200, SAMPLES.collectorTooOld], [200, SAMPLES.off]];
  await withServer(script, async (base) => {
    const sink = capture({ tty: false });
    await watchLoop({ apiBaseUrl: base, token: "t", out: sink.out, tty: false, colour: false, local: () => ALL_WELL, maxPolls: 4, sleep: noSleep([]) });
    const text = sink.text();
    assert.ok(!text.includes(ESC) && !text.includes(BEL), JSON.stringify(text));
    assert.equal(text, [
      `● ${SAMPLES.running.line}`,
      `● ${SAMPLES.collectorTooOld.line}`,
      `! ${healthText(SAMPLES.collectorTooOld, ALL_WELL)}`,
      `○ ${NOTHING_RUNNING}`,
      ""
    ].join("\n"));
  });
});

test("an abort (Ctrl-C) stops between polls and puts the terminal back", async () => {
  await withServer([[200, SAMPLES.running]], async (base) => {
    const sink = capture({ tty: true });
    const controller = new AbortController();
    const result = await watchLoop({
      apiBaseUrl: base, token: "t", out: sink.out, tty: true, colour: true, local: () => ALL_WELL, signal: controller.signal,
      sleep: async () => { controller.abort(); }
    });
    assert.equal(result.exitCode, 0);
    assert.ok(sink.text().endsWith(`${oscTitle("")}${ESC}[23;0t${ESC}[?25h`));
  });
});

// ------------------------------------------------------------- the CLI ---

function machine() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ascenda-watch-"));
  const home = path.join(root, "home");
  fs.mkdirSync(home, { recursive: true });
  return {
    root,
    home,
    env: { HOME: home, USERPROFILE: home, ASCENDA_HOME: path.join(home, ".ascenda"), ASCENDA_TOOL_INSTALLATION_ID: "", ASCENDA_EVENT_WRITE_TOKEN: "", NO_COLOR: "1", CLAUDE_CONFIG_DIR: "" },
    cleanup: () => fs.rmSync(root, { recursive: true, force: true })
  };
}

function run(m, args, env = {}) {
  return new Promise((resolve) => {
    const child = spawn("node", [CLI, ...args], { cwd: m.root, env: { ...process.env, ...m.env, ...env } });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("close", (status) => resolve({ status, stdout, stderr }));
    child.stdin.end();
  });
}

test("watch --once prints one plain frame from the account and exits", async () => {
  await withServer(etagServer(SAMPLES.running), async (base, requests) => {
    const m = machine();
    const result = await run(m, ["watch", "--once"], { ASCENDA_API_BASE_URL: base, ASCENDA_EVENT_WRITE_TOKEN: "test-token" });
    assert.equal(result.status, 0, result.stderr);
    const lines = result.stdout.trim().split("\n");
    assert.equal(lines[0], `● ${SAMPLES.running.line}`);
    assert.match(lines[1], /^! Claude Code's hooks aren't registered on this machine/, "nothing set up in this throwaway home");
    assert.equal(requests.length, 1);
    assert.equal(requests[0].auth, "Bearer test-token");
    m.cleanup();
  });
});

test("watch on a plugin install counts the plugin's hooks as registered", async () => {
  await withServer(etagServer(SAMPLES.running), async (base) => {
    const m = machine();
    fs.mkdirSync(path.join(m.home, ".claude"), { recursive: true });
    fs.writeFileSync(path.join(m.home, ".claude", "settings.json"), JSON.stringify({ enabledPlugins: { "ascenda@ascenda-one": true } }));
    const result = await run(m, ["watch", "--once"], { ASCENDA_API_BASE_URL: base, ASCENDA_EVENT_WRITE_TOKEN: "test-token" });
    assert.equal(result.stdout.trim(), `● ${SAMPLES.running.line}`);
    m.cleanup();
  });
});

test("watch when unpaired says what it's for and how to pair, and sends nothing", async () => {
  await withServer([[200, SAMPLES.running]], async (base, requests) => {
    const m = machine();
    const result = await run(m, ["watch"], { ASCENDA_API_BASE_URL: base });
    assert.equal(result.status, 1);
    assert.match(result.stdout, /roughly how long until all your running agents are done/);
    assert.match(result.stdout, /To pair: {2}npx @ascenda-one\/claude-code-hooks pair/);
    assert.doesNotMatch(result.stdout, /local-only/);
    assert.equal(requests.length, 0);
    m.cleanup();
  });
});

test("watch on a local-only install says so before offering to pair", async () => {
  await withServer([[200, SAMPLES.running]], async (base, requests) => {
    const m = machine();
    fs.mkdirSync(path.join(m.home, ".ascenda"), { recursive: true });
    fs.writeFileSync(path.join(m.home, ".ascenda", "credentials.json"), JSON.stringify({
      apiBaseUrl: base, toolInstallationId: "claude_code:00000000-0000-4000-8000-000000000009", localOnly: true, installedAt: "2026-12-01T00:00:00Z"
    }));
    const result = await run(m, ["watch"]);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /This install is local-only/);
    assert.equal(requests.length, 0);
    m.cleanup();
  });
});

test("watch with a rejected token says to pair again", async () => {
  await withServer([[401]], async (base) => {
    const m = machine();
    const result = await run(m, ["watch", "--once"], { ASCENDA_API_BASE_URL: base, ASCENDA_EVENT_WRITE_TOKEN: "revoked" });
    assert.equal(result.status, 1);
    assert.match(result.stdout, /Pair again, then rerun watch/);
    m.cleanup();
  });
});

test("watch keeps going when Ascenda can't be reached", async () => {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  await new Promise((resolve) => server.close(resolve));
  const m = machine();
  const result = await run(m, ["watch", "--once"], { ASCENDA_API_BASE_URL: base, ASCENDA_EVENT_WRITE_TOKEN: "t" });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /^✗ Can't reach Ascenda: the server could not be reached\.$/m);
  m.cleanup();
});
