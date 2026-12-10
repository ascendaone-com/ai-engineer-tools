// Preloaded by every test script in this repository (node --test --require).
// It keeps a test run off the machine it runs on.
//
// A collector resolves its state from three places, and a developer's machine
// has all three: the home directory (~/.ascenda/credentials.json names the
// event log and the backend), ASCENDA_HOME, and the ASCENDA_* variables a
// shell profile exports. A test that inherits any of them runs its fixtures
// against the real install. One full run on a paired laptop whose profile
// exported ASCENDA_EVENT_LOG_FILE appended 394 fixture rows to that
// developer's own event log, among them rows recording refused and failed
// deliveries that read like an outage.
//
// So, before any test file loads:
//
//  1. HOME (and USERPROFILE, which is what os.homedir() reads on Windows)
//     point at a throwaway directory.
//  2. Every ASCENDA_* variable is removed. Not a list of the known ones: the
//     next setting someone adds should be covered without anyone remembering
//     to add it here. A suite that needs one sets it after requiring this
//     file, and a test that needs one sets it itself.
//
// Each workspace's test script requires this file directly, or through its
// own tests/isolateHome.cjs when it has suite-specific settings to add.
// scripts/tests/testIsolation.test.mjs fails when a workspace's test script
// stops doing so.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

for (const name of Object.keys(process.env)) {
  if (name.toUpperCase().startsWith("ASCENDA_")) delete process.env[name];
}

const home = fs.mkdtempSync(path.join(os.tmpdir(), "ascenda-test-home-"));
process.env.HOME = home;
process.env.USERPROFILE = home;
