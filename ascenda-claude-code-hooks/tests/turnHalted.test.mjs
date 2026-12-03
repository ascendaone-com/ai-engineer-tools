import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mapClaudeEvent } from "../dist/mapClaudeEvent.js";

// `resumesAt` on the cloud event, read from settings and the stored status
// line quota in a temporary home, so the developer's own auto-continue
// setting can't leak in. The same reading feeds the live bus
// (liveStop.test.mjs); this pins that the cloud event gets it too.

const ENV_KEYS = ["HOME", "ASCENDA_HOME", "CLAUDE_CONFIG_DIR", "CLAUDE_PROJECT_DIR", "ASCENDA_CLAUDE_MANAGED_SETTINGS"];

function withHome({ autoContinue, quota }, run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ascenda-halted-"));
  const saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  try {
    process.env.HOME = root;
    process.env.ASCENDA_HOME = path.join(root, ".ascenda");
    process.env.CLAUDE_CONFIG_DIR = path.join(root, ".claude");
    process.env.CLAUDE_PROJECT_DIR = root;
    process.env.ASCENDA_CLAUDE_MANAGED_SETTINGS = path.join(root, "no-managed-settings.json");
    fs.mkdirSync(path.join(root, ".claude"), { recursive: true });
    if (autoContinue !== undefined) {
      fs.writeFileSync(path.join(root, ".claude", "settings.json"), JSON.stringify({ autoContinueAtUsageLimit: autoContinue }));
    }
    if (quota) {
      fs.mkdirSync(path.join(root, ".ascenda"), { recursive: true });
      fs.writeFileSync(path.join(root, ".ascenda", "claude-quota.json"), JSON.stringify(quota));
    }
    return run();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const exhausted = () => {
  const now = Math.floor(Date.now() / 1000);
  const resetsAt = now + 90 * 60;
  return { resetsAt, quota: { capturedAt: now, fiveHour: { usedPercentage: 100, resetsAt } } };
};

const rateLimited = { session_id: "s1", hook_event_name: "StopFailure", error: "rate_limit" };

test("a usage limit the agent will carry on from says when, as a number", () => {
  const { resetsAt, quota } = exhausted();
  const [event] = withHome({ autoContinue: true, quota }, () => mapClaudeEvent("StopFailure", rateLimited));
  assert.equal(event.eventType, "ai_turn_halted");
  assert.equal(event.metadata.errorKind, "rate_limit");
  assert.equal(event.metadata.resumesAt, resetsAt);
});

test("without auto-continue there's no reset to wait for, so no resumesAt", () => {
  const { quota } = exhausted();
  for (const autoContinue of [false, undefined]) {
    const [event] = withHome({ autoContinue, quota }, () => mapClaudeEvent("StopFailure", rateLimited));
    assert.equal(event.metadata.errorKind, "rate_limit");
    assert.equal("resumesAt" in event.metadata, false);
  }
});

test("an error that isn't a usage limit never reads the reset", () => {
  const { quota } = exhausted();
  const [event] = withHome({ autoContinue: true, quota }, () => mapClaudeEvent("StopFailure", { ...rateLimited, error: "server_error" }));
  assert.equal(event.metadata.errorKind, "error");
  assert.equal("resumesAt" in event.metadata, false);
});
