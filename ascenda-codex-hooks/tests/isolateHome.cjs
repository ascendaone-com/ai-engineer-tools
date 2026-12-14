// Preloaded by the test script (node --test --require). Points HOME at a
// throwaway directory so anything that resolves ~/.ascenda — the machine
// salt, the turn-timing state this adapter writes on UserPromptSubmit — reads
// and writes test state, never this machine's real identity files. The mapper
// tests below are pure, but the package's own CLI is not, and a test that
// grows into calling it should not silently start writing to a developer's
// real home. Same file, same reason, as ascenda-claude-code-hooks.

// The throwaway HOME, and a clean slate of ASCENDA_* variables, come from the
// shared preload. Everything below is this suite's own.
require("../../scripts/testIsolation.cjs");

// Codex reads its user files from here when it is set, and so does setup.
// Cleared so a run on a machine that sets it still writes under the
// throwaway HOME; tests that need it set it.
delete process.env.CODEX_HOME;

// Hooks deliver from a detached flusher by default. Tests that read what one
// hook process sent before it exited run the inline path.
process.env.ASCENDA_HOOK_DELIVERY = "inline";

// A release-stamped bundle's flusher checks GitHub for a newer release. CI
// stamps the bundles these tests run, so the check is off here; releaseCheck
// has its own tests in tool-kit.
process.env.ASCENDA_DISABLE_UPDATE_CHECK = "true";
