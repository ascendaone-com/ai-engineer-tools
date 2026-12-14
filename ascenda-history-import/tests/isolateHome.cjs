// Preloaded by the test script (node --test --require). Points HOME at a
// throwaway directory so anything that resolves ~/.ascenda — the machine
// salt, the work-context registry — reads and writes test state, never this
// machine's real identity files. Before this, every test that built a wire
// payload was silently exercising the developer's own salt; with the
// context registry recording labels as a side effect of payload building,
// that graduated from untidy to polluting.

// The throwaway HOME, and a clean slate of ASCENDA_* variables, come from the
// shared preload. Everything below is this suite's own.
require("../../scripts/testIsolation.cjs");

// The store paths answer to these too, so a developer who sets either would
// otherwise run the suite against their own stores.
delete process.env.CLAUDE_CONFIG_DIR;
delete process.env.CODEX_HOME;
delete process.env.ASCENDA_ZSTD_DECODER;
