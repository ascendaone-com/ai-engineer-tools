/**
 * The metric-key vocabulary.
 *
 * `eventKind` has had a canonical vocabulary and a guard since three invented
 * event names shipped and were bucketed as `unclassified`. The keys *inside*
 * `metrics{}` never got one: `metrics` was typed `Record<string, ...>`, so any
 * spelling compiled, shipped, and was accepted. Whether anything downstream
 * could read it was left to whoever wrote the reader.
 *
 * It could not. The Cursor extractor emitted `contextUsagePercent` — Cursor's
 * own column name — while every consumer looked up `contextWindowPeakPct`. The
 * value arrived, was stored, and read as "not collected" for roughly 8,720
 * imported rows. Nothing raised at any point: not the compiler, not ingestion,
 * not a test. The gauge showed a dash and that was the only symptom.
 *
 * This module is the missing half. Every key an extractor may put in `metrics`
 * is declared here with the one thing the old shape could not express — **who
 * reads it**. `MetricKey` is the union of these names and `metrics` is typed
 * against it, so an unregistered key is now a compile error rather than a
 * silent no-op. That is the same enforcement `eventKind` already has, and it
 * is deliberately the primary guard: a static scan of extractor source was
 * tried first and produced false positives (`size`, `window`, `0`) from
 * nested expressions, and a guard that cries wolf gets switched off.
 *
 * ## `readBy` is the point
 *
 * A key is not "good" because something reads it — several here are read by
 * nobody on purpose, and that is a legitimate, declared state:
 *
 * - `backend`  — a server-side reader resolves it. `backendAliases` lists the
 *                spellings that reader accepts, canonical first. If this is
 *                wrong the key is silently dropped, which is the bug above.
 * - `handoff`  — `localHandoff.ts` reads it for the desktop app, on the
 *                machine. This names a READER, not an egress rule: `ship.ts`
 *                copies a `metrics` entry into wire metadata whoever reads
 *                it, so a `handoff` key still travels. Read the other way
 *                round — "handoff means it stays local" — this list would be
 *                a disclosure claim it cannot keep. The egress rule is
 *                `family: "local"`, below.
 * - `diagnostic` — read by neither, and meant to be. These are the honesty
 *                counters: unparsed lines, unreadable files, which timeline
 *                fallback dated a session. They exist so a reader can tell
 *                "nothing happened" from "this store could not answer", and
 *                deleting them because nothing consumes them would destroy
 *                exactly the signal they were added to preserve.
 *
 * ## Keeping it true
 *
 * `readBy: "handoff"` is checked against `localHandoff.ts` by the guard test
 * in this repo. `readBy: "backend"` cannot be — the reader lives in the
 * backend — so `backendAliases` mirrors it by hand and a counterpart test on
 * the backend pins the same list from the other side. Two mirrors, each self-checked. That does not make drift
 * impossible; it makes drift *visible*, which is strictly more than the
 * nothing that was there before.
 *
 * ## `family` is the other half
 *
 * `readBy` answers who reads a key. It cannot answer who was TOLD about it,
 * and nothing here could, so nothing did. A key could be declared, typed,
 * resolved by a backend reader and shipped for months while the sentence a
 * person read at pairing listed three families and reads shut.
 *
 * That defect does not look like a defect at any point. Every key arrives in
 * its own reviewed change; each is defensible on its own; no test fails,
 * because no test knows the list of what leaves was meant to be complete. The
 * promise decays by addition somewhere else entirely.
 *
 * So `family` is required, and it sits here rather than beside the copy: the
 * declaration site that already refuses an unregistered key is the one that
 * should refuse an undisclosed one. `diagnostic` keys need a family too — read
 * by nobody is not the same as sent to nobody.
 *
 * Adding a key: declare it here first, with both halves. If it is `backend`,
 * add the spelling to the backend's reader in the same change, or it will not
 * be read. If its family is one the collector's pairing disclosure does not
 * already name, widen that copy — `setupDisclosure.test.mjs` fails until it is
 * widened, or until the key is classified `transport`/`local` with a written
 * reason. Classifying it is the point; the reason is the artefact.
 */

import type { Disclosure } from "./index";

/** Who consumes a metric key. See the module docblock — `diagnostic` is a
 * declared destination, not a gap. */
export type MetricReader = "backend" | "handoff" | "diagnostic";

export interface MetricKeySpec {
  readonly readBy: readonly MetricReader[];
  /**
   * What the person was told about this key, as a disclosure family — or
   * `transport`/`local` with a reason in {@link MetricKeySpec.note}.
   *
   * `readBy` says who consumes a key. This says who was told it leaves, which
   * is the half that had no home: a key could be registered here, resolved by
   * a backend reader and shipped, and nothing could ask whether the person had
   * ever been told. Required, so a new key is classified at the declaration
   * site rather than defaulting to undisclosed.
   *
   * A `diagnostic` key still needs one. Read by nobody is not the same as
   * sent to nobody, and every key in this file that a live collector emits
   * reaches the wire whatever resolves it on the other side.
   */
  readonly family: Disclosure;
  /** Only for `backend` keys: the spellings the server-side reader accepts,
   * canonical first. Mirrors the C# alias list; the backend pins the same. */
  readonly backendAliases?: readonly string[];
  /** Stated wherever the number alone is ambiguous — the mismatch this module
   * exists for was half a naming problem and half a unit problem. */
  readonly unit?: string;
  readonly note?: string;
}

// Two groups, not one list, mirroring the backend's
// `TelemetryMetadataKeys.ResolveContextOccupancy`: the canonical spellings
// share an ambiguous unit (fraction or percent, told apart by a > 1.0
// heuristic), while `contextUsagePercent` is unit-explicit — Cursor stores a
// percent, so the backend divides it by 100 unconditionally. The canonical
// group is tried first, so an event carrying both resolves on the canonical.
const CONTEXT_WINDOW_CANONICAL_ALIASES = [
  "contextWindowPeakPct",
  "context_window_peak_pct",
  "contextWindowPct",
  "context_window_pct"
] as const;

// Kept so already-imported rows stay readable; never merged into the
// canonical group, because sharing that group's heuristic would read a
// sub-1% session as 100× its true occupancy.
const CONTEXT_WINDOW_CURSOR_PERCENT_ALIASES = ["contextUsagePercent"] as const;

export const METRIC_KEYS = {
  extractorRevision: {
    family: "transport",
    readBy: ["backend"],
    backendAliases: ["extractorRevision"],
    note: "Which rung of the store's extractor produced the row; the backend replaces a stored row when a higher one arrives under the same importKey."
  },
  // ── Read by a backend reader ────────────────────────────────────────────
  contextWindowPeakPct: {
    family: "context",
    readBy: ["backend", "handoff"],
    backendAliases: CONTEXT_WINDOW_CANONICAL_ALIASES,
    unit: "fraction of the context window (0–1; uncapped for >200k contexts)",
    note: "Claude Code reports a true per-session peak. Cursor reports its composer's last known occupancy under the same key — the closest its store can answer, and not the same measurement."
  },
  contextUsagePercent: {
    family: "context",
    readBy: ["backend", "handoff"],
    backendAliases: CONTEXT_WINDOW_CURSOR_PERCENT_ALIASES,
    unit: "percent (0–100)",
    note: "Cursor's own column name. Superseded by contextWindowPeakPct on the wire; kept because the handoff reads it and imported rows carry it. Unit-explicit on the backend: always divided by 100, never put through the fraction-or-percent heuristic."
  },
  promptCount: { family: "counts", readBy: ["backend", "handoff"], backendAliases: ["promptCount", "prompt_count"] },
  sessionMinutes: { family: "session", readBy: ["backend"], backendAliases: ["sessionMinutes", "session_minutes"], unit: "minutes" },
  durationBucket: { family: "session", readBy: ["backend", "handoff"], backendAliases: ["durationBucket", "duration_bucket"] },
  afterHoursPrompts: { family: "clock", readBy: ["backend", "handoff"], backendAliases: ["afterHoursPrompts", "after_hours_prompts"] },
  /** Input tokens billed at the full rate: cache reads and cache writes
   * excluded. Every extractor ships it on this definition, so
   * `inputTokens + cacheReadTokens + cacheCreationTokens` is the whole input. */
  inputTokens: { family: "context", readBy: ["backend"], backendAliases: ["inputTokens", "input_tokens"], unit: "tokens" },
  outputTokens: { family: "context", readBy: ["backend"], backendAliases: ["outputTokens", "output_tokens"], unit: "tokens" },
  /** Input tokens served from the prompt cache. Not part of `inputTokens`. */
  cacheReadTokens: { family: "context", readBy: ["backend"], backendAliases: ["cacheReadTokens", "cache_read_tokens"], unit: "tokens" },
  queuedPrompts: { family: "counts", readBy: ["backend"], backendAliases: ["queuedPrompts", "queued_prompts"] },
  linesChangedBucket: { family: "edits", readBy: ["backend"], backendAliases: ["linesChangedBucket", "lines_changed_bucket"] },

  gitAction: {
    family: "git",
    readBy: ["backend"],
    backendAliases: ["gitAction", "git_action"],
    note: "The live hooks set it on a shell event; the git extractor sets it to commit on each commit event it emits."
  },
  accountKey: {
    family: "session",
    readBy: ["backend"],
    backendAliases: ["accountKey", "account_key"],
    note: "Machine-salted digest of the Claude config folder plus the plan tier, from deriveAccountKey. Same value the live hooks send, so two profiles on one machine stay apart. Never a token, email or account id. Absent when no salt is readable."
  },
  repoKey: {
    family: "repo",
    readBy: ["backend"],
    backendAliases: ["repoKey", "repo_key"],
    note: "Same derivation as the live hooks (forgeRepoKey of the github.com remote), so a commit joins a session and a pull request. Absent for other forges, a checkout with no remote, and when repo keys are turned off."
  },
  branchKey: {
    family: "repo",
    readBy: ["backend"],
    backendAliases: ["branchKey", "branch_key"],
    note: "forgeBranchKey of the repository and the branch a commit is reachable from. Absent on the default branch, like the live hooks."
  },

  // Codex's own usage-limit readings: `rate_limits` on its token_count lines,
  // main thread only. The limit's id and name, the plan and the credit
  // balance on the same object are never read. A session whose rollouts
  // carried no readings has none of these keys.
  //
  // `family: "local"`, all seven. They say how much of an allowance was left
  // on an account with the provider, which is a fact about the account and
  // not about how the work went, so they are read on the machine and never
  // sent. `ship.ts` leaves a `local` key out of the wire payload, and
  // `localMetricKeys.test.mjs` holds it to that.
  usageLimitShortPeakPct: {
    family: "local",
    readBy: ["handoff"],
    unit: "percent (0–100), whole number",
    note: "Stays on the machine: an account's allowance, not the work. The largest used_percent of the short (primary) window the session saw. Five hours on every build seen; usageLimitShortWindowMinutes says. Each day slice carries that day's own peak under the same name."
  },
  usageLimitLongPeakPct: {
    family: "local",
    readBy: ["handoff"],
    unit: "percent (0–100), whole number",
    note: "Stays on the machine, as the short window does. The same for the long (secondary) window. Weekly on every build seen."
  },
  usageLimitShortWindowMinutes: {
    family: "local",
    readBy: ["handoff"],
    unit: "minutes",
    note: "Stays on the machine. The short window's size as the rollout reported it, never assumed."
  },
  usageLimitLongWindowMinutes: {
    family: "local",
    readBy: ["handoff"],
    unit: "minutes",
    note: "Stays on the machine. The long window's size as the rollout reported it."
  },
  usageLimitReached: {
    family: "local",
    readBy: ["handoff"],
    unit: "boolean",
    note: "Stays on the machine. True when a reading carried a non-null rate_limit_reached_type. Present only beside the peaks."
  },
  usageLimitReachedType: {
    family: "local",
    readBy: ["handoff"],
    note: "Stays on the machine. Which limit was hit: primary, secondary, or other for any value outside that list."
  },
  usageLimitFirstReachedAt: {
    family: "local",
    readBy: ["handoff"],
    unit: "ISO 8601 instant",
    note: "Stays on the machine. The first reading that carried a reached type."
  },

  // ── Read by the local handoff only ──────────────────────────────────────
  activeMinutes: { family: "session", readBy: ["handoff"], unit: "minutes" },
  syntheticPromptLines: {
    family: "reading",
    readBy: ["handoff"],
    unit: "lines",
    note: "Main-thread user lines the runtime wrote on the person's behalf (notifications, its own bookkeeping, slash-command wrappers, interrupt markers) and promptCount left out. Claude Code only; the receipt for the handoff's promptBasis. Counted per transcript, so a resumed transcript's copies count again."
  },
  repeatedLines: {
    family: "reading",
    readBy: ["diagnostic"],
    unit: "lines",
    note: "Lines read but left out of every count because they repeat one already read: a uuid seen earlier in the same transcript (a resume can write the same lines twice), or, in a forked subagent's transcript, a line its parent's main transcript holds. Claude Code only; shipped when above 0."
  },
  dispatchedPromptLines: {
    family: "reading",
    readBy: ["handoff"],
    unit: "lines",
    note: "Main-thread user lines that read as typed but are the prompt of a chip that launched the session, so promptCount left them out. Counted once per line across the store, as prompts are. Claude Code only; written beside promptBasis: typed_once."
  },
  interruptedRuns: {
    family: "waiting",
    readBy: ["handoff"],
    unit: "runs",
    note: "Agent turns the person cut short with an interrupt while the turn was still going. A count per session, never a rate. Claude Code only; a handoff that counted them says so with interruptedRunsCounted, and absent means not counted, never zero."
  },
  /**
   * The two halves of `activeMinutes`, and deliberately two keys.
   *
   * They partition it exactly, so a reader can add them — but there is no
   * third key holding the sum, because the sum is `activeMinutes` and it
   * already exists. Presenting one combined "active" figure in place of these
   * is the thing the split was added to stop: an hour of typing and an hour of
   * watching an agent work are not the same hour, and a single number says
   * they are.
   */
  handsOnMinutes: {
    family: "session",
    readBy: ["handoff"],
    unit: "minutes",
    note: "Active time immediately preceding a human prompt — the only interval a transcript can show a person present for, because the prompt at its end is the evidence."
  },
  agentSupervisingMinutes: {
    family: "session",
    readBy: ["handoff"],
    unit: "minutes",
    note: "The remaining active time: the agent was working and the person was not typing. NOT a claim that anyone watched it — nothing in a transcript could show that. Never render as attention."
  },
  // The split's honesty counters. Read by neither the backend nor the handoff
  // on purpose: they exist so a thin or posture-blind session can be told from
  // a complete one, and a reader that ignores them is choosing to, rather than
  // being unable to.
  activeSplitInstants: {
    family: "session",
    readBy: ["diagnostic"],
    note: "Distinct timestamps the split ran over, after collapsing ties. The denominator: two minutes off four instants and off four hundred are not the same measurement."
  },
  activeSplitUndatedLines: {
    family: "session",
    readBy: ["diagnostic"],
    note: "Known lines carrying a timestamp that would not parse. Absent from the timeline, so both halves are short by an unknown amount and only this says so."
  },
  activeSplitUnposturedInstants: {
    family: "posture",
    readBy: ["diagnostic"],
    note: "Instants reached before any permissionMode had been declared. Their supervising time lands in the unknown band, which is a blind spot rather than a posture."
  },
  afterHoursRequests: { family: "clock", readBy: ["handoff"] },
  approximateLintErrorsCount: { family: "outcome", readBy: ["handoff"] },
  canceledCount: { family: "outcome", readBy: ["handoff"] },
  chatEditCount: { family: "edits", readBy: ["handoff"] },
  compactionCount: {
    family: "context",
    readBy: ["handoff"],
    note: "The backend counts context_compression_* event rows, not this key. Both are emitted; this one is for the handoff."
  },
  contextWindowPeakTokens: {
    family: "context",
    readBy: ["handoff", "backend"],
    backendAliases: ["contextWindowPeakTokens"],
    unit: "tokens",
    note: "The measured quantity, with no assumed denominator. Prefer this to the ratio for any within-person baseline."
  },
  contextWindowTokens: {
    family: "context",
    readBy: ["handoff"],
    unit: "tokens",
    note: "Codex: the model_context_window the rollout itself recorded — the real denominator its contextWindowPeakPct was computed against. VS Code: the largest modelConfiguration.contextSize a Copilot request recorded. Claude Code records no window and its ratio assumes 200k; absent here means the store never said."
  },
  date: { family: "clock", readBy: ["handoff"] },
  errorCount: { family: "outcome", readBy: ["handoff"] },
  filesChangedCount: { family: "edits", readBy: ["handoff"] },
  humanChangesCount: { family: "edits", readBy: ["handoff"] },
  linesAdded: { family: "edits", readBy: ["handoff"] },
  linesRemoved: { family: "edits", readBy: ["handoff"] },
  primaryModel: {
    family: "model",
    readBy: ["backend", "handoff"],
    backendAliases: ["primaryModel", "primary_model"],
    note: "Read twice: the desktop's local handoff folds it, and a server-side reader resolves it to group a bucket's sessions by the model that served them. Declared handoff-only until 23 Sep 2026 — see toolName for why that direction of mistake has no symptom."
  },
  primaryEffort: {
    family: "model",
    readBy: ["handoff", "backend"],
    backendAliases: ["primaryEffort", "primary_effort"],
    note: "Claude Code and Codex: the effort level on most of the session's main-thread model turns, as the store wrote it (low, medium, high, xhigh). Absent where the store wrote none, which older Claude Code builds didn't. ship.ts adds effortClass beside it on the way out. The ordered switches ride beside metrics as effortChanges, since a list can't be a metric. A backend reader resolves it for the org spend-and-waste aggregate."
  },
  modelRoute: {
    family: "model",
    readBy: ["handoff"],
    note: "Who served the session's model, one word: direct, bedrock, vertex, azure, gateway, custom_endpoint, local. Codex reads session_meta.model_provider (a provider not built into Codex reads as custom_endpoint, never its name); Claude Code and the other stores read only the slug's own prefix, so a plain slug leaves it off. Never a URL, host or region. ship.ts derives it from primaryModel where the extractor set none. The backend reader arrives in its own change."
  },
  modelTurns: {
    family: "model",
    readBy: ["handoff", "backend"],
    backendAliases: ["modelTurns"],
    note: "Claude Code and Codex: the session's model mix as a JSON object in a string, raw slug to count, at most 8 entries, largest first. The counts are the ones primaryModel is chosen from (Claude Code: main-thread API messages plus advisor iterations; Codex: turn_context lines on every thread), so its largest entry is primaryModel unless two models tie. Turns past the cap are in modelTurnsOmitted. See modelTurns.ts."
  },
  modelTurnsOmitted: {
    family: "model",
    readBy: ["handoff"],
    note: "Turns on models left out of modelTurns by its cap, or on a slug too long to be a model id. Absent when nothing was left out."
  },
  mainThreadToolCallCount: {
    family: "tools",
    readBy: ["handoff"],
    note: "Claude Code and Codex: tool calls the session's own thread issued, subagents excluded. The denominator for mainThreadToolFailureCount. Equal to toolCallCount on Claude Code, which already counts the main thread only; Codex's toolCallCount includes subagent threads."
  },
  mainThreadToolFailureCount: {
    family: "outcome",
    readBy: ["handoff"],
    note: "Claude Code and Codex: main-thread tool calls whose result was an error, one per call. Same basis as mainThreadToolCallCount, so the two divide. toolFailureCount keeps its meaning (it adds subagent failures and API errors) and is not a numerator for toolCallCount."
  },
  requestCount: { family: "counts", readBy: ["handoff"] },
  sessionStartedAt: { family: "session", readBy: ["handoff"] },
  subagentComposers: { family: "counts", readBy: ["handoff"] },
  subagentToolCallCount: {
    family: "tools",
    readBy: ["handoff"],
    note: "Claude Code only: calls made inside subagent transcripts, kept out of toolCallCount so the main-loop count matches what the wire events carry."
  },
  subagentTranscripts: { family: "counts", readBy: ["handoff"] },
  toolCallCount: {
    family: "tools",
    readBy: ["handoff"],
    note: "The backend counts ai_tool_call_started event rows, not this key — same split as compactionCount. Deduplicated on the tool-call id; see each extractor for what one call means in its store."
  },
  toolCallsUndated: {
    family: "tools",
    readBy: ["handoff"],
    note: "Cursor only: calls whose every record carries an empty createdAt. Counted in toolCallCount, but no event exists for them — the wire total is smaller than this session count by exactly this number."
  },
  toolFailureCount: { family: "outcome", readBy: ["handoff"] },
  totalEntryCount: { family: "counts", readBy: ["handoff"] },
  userModifiedEditCount: {
    family: "edits",
    readBy: ["handoff"],
    note: "Null, never 0 — Claude Code never sets userModified true, so 0 would assert 'no AI edit was ever corrected by hand'."
  },

  // ── Diagnostic: read by nobody, on purpose ──────────────────────────────
  abandonedPromptCount: { family: "counts", readBy: ["diagnostic"] },
  // Epoch-marker metrics. The marker is local-only and never reaches the wire
  // (see EXTRACTION_EPOCH_KIND), but it travels as a NormalizedHistoricalEvent
  // and so is keyed by the same vocabulary.
  windowOldest: { family: "session", readBy: ["handoff"], note: "Oldest event the extraction saw — the marker's left edge." },
  windowNewest: { family: "session", readBy: ["handoff"], note: "Newest event the extraction saw — the marker's right edge." },
  projectsWithNoReadableTranscript: { family: "reading", readBy: ["diagnostic"] },
  unparsedComposerHeaders: { family: "reading", readBy: ["diagnostic"] },
  unknownComposerHeaderTypes: { family: "reading", readBy: ["diagnostic"] },
  orphanedBubbles: { family: "reading", readBy: ["diagnostic"] },
  orphanedSubagentBubbles: { family: "reading", readBy: ["diagnostic"] },
  sessionsWithoutTimeline: { family: "reading", readBy: ["diagnostic"] },
  sessionsWithOnlyInheritedLines: {
    family: "reading",
    readBy: ["diagnostic"],
    note: "Claude Code transcripts holding nothing but a copy of an ancestor's history, so no line's instant is theirs and no session is emitted for them. Excluded by rule, not a read failure: the work is in the transcript that owns it."
  },
  emptyComposers: { family: "reading", readBy: ["diagnostic"] },
  apiErrorCount: { family: "outcome", readBy: ["diagnostic"] },
  assistantTurns: { family: "counts", readBy: ["diagnostic"] },
  compactionAutoCount: { family: "context", readBy: ["diagnostic"] },
  compactionManualCount: { family: "context", readBy: ["diagnostic"] },
  editDayCount: { family: "clock", readBy: ["diagnostic"] },
  emptyChatSessions: { family: "reading", readBy: ["diagnostic"] },
  gitBranch: { family: "repo", readBy: ["diagnostic"] },
  linesChanged: { family: "edits", readBy: ["diagnostic"] },
  malformedChatSessionLines: { family: "reading", readBy: ["diagnostic"] },
  malformedHistoryEntries: { family: "reading", readBy: ["diagnostic"] },
  mode: { family: "posture", readBy: ["diagnostic"] },
  modelCount: { family: "model", readBy: ["diagnostic"] },
  modelSwitchCount: { family: "model", readBy: ["diagnostic"] },
  rapidRepromptCount: { family: "counts", readBy: ["diagnostic"] },
  schemaUnreadable: { family: "reading", readBy: ["diagnostic"] },
  sessionCount: { family: "session", readBy: ["diagnostic"] },
  sessionsFromBubbleTimeline: { family: "reading", readBy: ["diagnostic"] },
  sessionsFromCheckpointTimeline: { family: "reading", readBy: ["diagnostic"] },
  sessionsFromRecencyTimeline: { family: "reading", readBy: ["diagnostic"] },
  subagentAssistantTurns: { family: "counts", readBy: ["backend"], backendAliases: ["subagentAssistantTurns"] },
  subagentPrompts: { family: "counts", readBy: ["diagnostic"] },
  subagentTokensTotal: { family: "context", readBy: ["diagnostic"] },
  // ── Cost-finding evidence (Claude Code). Counts only: skill, MCP server and
  // agent names stay on the machine. Each family ships behind its own seen
  // flag, so an absent key means "not measured", never zero.
  skillListingSeen: {
    family: "tools",
    readBy: ["diagnostic"],
    note: "Claude Code only: true when the transcript listed the skills in context (a skill_listing attachment). Without it the session ships no skill keys, since a skill can't be called unused off a list nobody saw. The backend reader arrives in its own change."
  },
  skillsListed: {
    family: "tools",
    readBy: ["diagnostic"],
    note: "Claude Code only: how many skills were in the session's context at the end, from its skill_listing attachments (an initial listing replaces the set, a later one adds to it). A count; the names aren't read past the fold. Shipped with skillListingSeen. The backend reader arrives in its own change."
  },
  skillsInvoked: {
    family: "tools",
    readBy: ["diagnostic"],
    note: "Claude Code only: distinct listed skills the session loaded, from invoked_skills attachments and Skill tool calls, main thread and subagents. Shipped with skillListingSeen. The backend reader arrives in its own change."
  },
  mcpListingSeen: {
    family: "tools",
    readBy: ["diagnostic"],
    note: "Claude Code only: true when the transcript recorded which MCP servers were in context (mcp_instructions_delta or deferred_tools_delta). Without it the session ships no MCP keys. The backend reader arrives in its own change."
  },
  mcpServersLoaded: {
    family: "tools",
    readBy: ["diagnostic"],
    note: "Claude Code only: distinct MCP servers in context at the end: servers with instructions, servers with deferred tools, and any server whose tool was called. Shipped with mcpListingSeen. The backend reader arrives in its own change."
  },
  mcpServersUsed: {
    family: "tools",
    readBy: ["diagnostic"],
    note: "Claude Code only: distinct MCP servers whose tools the session called, main thread and subagents, read from the raw mcp__<server>__<tool> name before toolName truncation. Shipped with mcpListingSeen. The backend reader arrives in its own change."
  },
  mcpServersFailed: {
    family: "tools",
    readBy: ["diagnostic"],
    note: "Claude Code only: distinct MCP servers a deferred_tools_delta reported as failed and that never loaded later in the session. Shipped with mcpListingSeen. The backend reader arrives in its own change."
  },
  speedSeen: {
    family: "model",
    readBy: ["backend"],
    backendAliases: ["speedSeen"],
    note: "Claude Code only: true once any owned assistant line carried usage.speed. Without it fastTurns and subagentFastTurns are absent, because the build didn't record the field. A backend reader resolves it for the org spend-and-waste aggregate."
  },
  fastTurns: {
    family: "model",
    readBy: ["diagnostic"],
    note: "Claude Code only: main-thread API messages (one per message, however many lines it spans) whose usage.speed was fast. Shipped with speedSeen. The backend reader arrives in its own change."
  },
  subagentFastTurns: {
    family: "subagents",
    readBy: ["backend"],
    backendAliases: ["subagentFastTurns"],
    note: "Claude Code only: subagent API messages whose usage.speed was fast, counted like fastTurns. Shipped with speedSeen. A backend reader resolves it for the org spend-and-waste aggregate."
  },
  deepTurns200k: {
    family: "context",
    readBy: ["diagnostic"],
    unit: "messages",
    note: "Claude Code only: main-thread API messages whose context (input + cache read + cache write tokens) was above 200,000. A fixed cut point, so sessions compare without the raw series. The backend reader arrives in its own change."
  },
  deepTurns400k: {
    family: "context",
    readBy: ["diagnostic"],
    unit: "messages",
    note: "Claude Code only: the same count above 400,000 tokens. The backend reader arrives in its own change."
  },
  premiumSubagents: {
    family: "subagents",
    readBy: ["diagnostic"],
    note: "Claude Code only: subagents whose receipt modelClass is in PREMIUM_MODEL_CLASSES (tool-kit: anthropic:opus, anthropic:fable). 0 for a session with no subagents. The backend reader arrives in its own change."
  },
  advisorMessageCount: {
    family: "counts",
    readBy: ["diagnostic"],
    note: "Claude Code only: advisor calls (a second model consulted inside one API message). Their tokens and models are already folded into the session totals and model mix, and this is the receipt for how much of that they are."
  },
  apiErrorMessageCount: {
    family: "outcome",
    readBy: ["diagnostic"],
    note: "Claude Code only: assistant lines the runtime flagged isApiErrorMessage, the error text shown where a reply should be. Counted apart from apiErrorCount, which reads the api_error system lines, so the two can be compared. Absent when there are none."
  },
  compactSummaryCount: {
    family: "context",
    readBy: ["diagnostic"],
    note: "Claude Code only: user lines flagged isCompactSummary, the summary a compaction leaves as the next turn's opening. A cross-check on compactionCount, which reads compact_boundary lines. Absent when there are none."
  },
  nestedSubagentCount: {
    family: "counts",
    readBy: ["diagnostic"],
    note: "Claude Code only: subagents launched by another subagent, linked by the agent id in the launching subagent's own tool results. Absent when there are none."
  },
  advisorTokensTotal: {
    family: "context",
    readBy: ["diagnostic"],
    unit: "tokens",
    note: "Claude Code only: input, output and cache tokens spent by advisor calls. A part of the session totals, not an addition to them."
  },
  /** Input tokens written to the prompt cache. Not part of `inputTokens`.
   * Absent, never 0, where the store doesn't record the figure. */
  cacheCreationTokens: {
    family: "context",
    readBy: ["backend"],
    backendAliases: ["cacheCreationTokens", "cache_creation_tokens"],
    unit: "tokens",
    note: "Prompt-cache writes, summed once per API message. Absent where the store never wrote the figure, which is not the same as none written."
  },
  cacheCreation5mTokens: {
    family: "context",
    readBy: ["diagnostic"],
    unit: "tokens",
    note: "The part of cacheCreationTokens written with the 5-minute lifetime. Absent on transcripts that only record the total."
  },
  cacheCreation1hTokens: {
    family: "context",
    readBy: ["diagnostic"],
    unit: "tokens",
    note: "The part of cacheCreationTokens written with the 1-hour lifetime. Absent on transcripts that only record the total."
  },
  headlessPromptLines: {
    family: "reading",
    readBy: ["diagnostic"],
    unit: "lines",
    note: "Claude Code only: user lines written by the Agent SDK or a headless run (entrypoint sdk-*). Nobody typed them, so promptCount leaves them out. Counted once per line across the store."
  },
  copilotCredits: {
    family: "context",
    readBy: ["diagnostic"],
    unit: "Copilot credits",
    note: "VS Code only: the sum of each Copilot request's copilotCredits, rounded to five decimal places. Absent where no request recorded the figure, which Copilot builds before Jun 2026 don't."
  },
  reasoningEffort: {
    family: "model",
    readBy: ["diagnostic"],
    note: "VS Code only: the modelConfiguration.reasoningEffort most of a Copilot session's requests ran with. Absent where no request recorded a model configuration."
  },
  tokensNotCollected: {
    family: "context",
    readBy: ["diagnostic"],
    note: "True when the store recorded no token figures for this session (Cursor builds that write a zero tokenCount, Codex rollouts from before token_count events). The token keys are then left off the event instead of being sent as 0, so absent and zero stay apart. Metrics are flat scalars with no null, so a flag beside the missing keys is the marker the contract allows."
  },
  unattributedSubagentTranscripts: {
    family: "reading",
    readBy: ["diagnostic"],
    note: "Claude Code only: flat subagent transcripts whose lines name no parent session, so they could not be folded anywhere."
  },
  duplicateChatSessions: {
    family: "reading",
    readBy: ["diagnostic"],
    note: "VS Code only: chat sessions seen in more than one place (a transferred session also in a workspace). Counted once. Copilot CLI uses it for a session written both as a directory and as an older flat file."
  },
  clientName: {
    family: "session",
    readBy: ["diagnostic"],
    note: "Copilot CLI: workspace.yaml's client_name, one constant word naming what started the CLI (vscode, vscode-agent-host); absent on sessions written before the field existed, which were the standalone CLI. Claude Code: claude-desktop-cowork on sessions read from Claude Desktop's Cowork config dirs, absent on the rest."
  },
  totalApiDurationMs: {
    family: "session",
    readBy: ["diagnostic"],
    unit: "milliseconds",
    note: "Copilot CLI only: session.shutdown.totalApiDurationMs, the time the session spent waiting on model calls. Absent where the session has no shutdown event."
  },
  selectedModel: {
    family: "model",
    readBy: ["diagnostic"],
    note: "Copilot CLI only: the model the person chose at session start (session.start.selectedModel), which is auto when they let the router pick. primaryModel is the model that served the session, so the two differ exactly when the router chose."
  },
  selectedModelClass: {
    family: "model",
    readBy: ["diagnostic"],
    note: "Copilot CLI only: classifyModelClass of selectedModel, so a session whose person picked auto reads router:auto beside the served model's class."
  },
  sessionsStartedFromBubble: {
    family: "reading",
    readBy: ["diagnostic"],
    note: "Cursor only: sessions whose start is the earliest message rather than the header's createdAt, which can sit months before anyone typed."
  },
  toolName: {
    family: "tools",
    readBy: ["backend"],
    backendAliases: ["toolName", "tool_name"],
    note: "Set per ai_tool_call_started event by #43's extractors. Declared diagnostic until 23 Sep 2026 on the belief that nothing resolved it server-side; two backend readers do — one to see a sub-agent dispatch, one composing per-tool metrics. This is the inverse of the mismatch this module was written for: contextUsagePercent was a key nobody read, and a key a reader resolves without being declared drops nothing, so it has no symptom at all. What it costs is that readBy stops being a true census of what the server sees, which is what you consult when deciding what a collector should stop sending. Registered after the fact in the first place: #38 and #43 merged past each other, and the union caught it on the next compile — metaLines all over again."
  },
  activity: {
    family: "git",
    readBy: ["diagnostic"],
    note: "Names what an editor_activity row is. The git extractor sends git_commit; the backend cadence reader keys on gitAction, and this is how a person reading the row tells it from an editor event."
  },
  isMergeCommit: { family: "git", readBy: ["diagnostic"], note: "True when the commit has more than one parent. A merge commit carries no size figures: they would only restate the commits it merged." },
  authoredByMe: { family: "git", readBy: ["diagnostic"], note: "Whether the commit's author email matches the git config email on this machine. The extractor emits only commits where it does, so today this is always true; the key exists so a wider read can be told apart." },
  linesAddedBucket: { family: "git", readBy: ["diagnostic"], note: "Lines added by a commit, in the same buckets as linesChangedBucket." },
  linesRemovedBucket: { family: "git", readBy: ["diagnostic"], note: "Lines removed by a commit, in the same buckets as linesChangedBucket." },
  gitReposRead: { family: "reading", readBy: ["diagnostic"], note: "Git extractor epoch: repositories whose history was read." },
  gitReposSkipped: { family: "reading", readBy: ["diagnostic"], note: "Git extractor epoch: repositories a transcript named that could not be read (deleted, not a repository, git failed)." },
  gitReposWithoutIdentity: { family: "reading", readBy: ["diagnostic"], note: "Git extractor epoch: repositories with no user.email in git config, so no commit could be called mine and none was emitted." },
  compactionOrdinal: {
    family: "context",
    readBy: ["diagnostic"],
    note: "Claude Code only: 1-based position of this compaction within its session, counting manual and auto together. Present on per-compaction context_compression_* rows. Older imports wrote one row per session and trigger at the session's last timestamp, with no ordinal and compactionCount set to the session total. Where a session has ordinal rows, a reader should ignore its rows without one."
  },
  toolResultCount: { family: "tools", readBy: ["diagnostic"] },
  toolResultErrorCount: { family: "outcome", readBy: ["diagnostic"] },
  unknownBubbles: { family: "reading", readBy: ["diagnostic"] },
  unknownLines: { family: "reading", readBy: ["diagnostic"] },
  metaLines: {
    family: "reading",
    readBy: ["diagnostic"],
    note: "Recognised-but-skipped transcript machinery (file-history-snapshot, queued-command, …). Split out of unknownLines by #43 so that number keeps meaning \"a type nobody has looked at\". Registered here after the fact: #41 and #43 merged past each other, and the union caught it on the next compile — which is this module doing its job."
  },
  unparsedBubbles: { family: "reading", readBy: ["diagnostic"] },
  unparsedChatSessionFiles: { family: "reading", readBy: ["diagnostic"] },
  unparsedHistoryFiles: { family: "reading", readBy: ["diagnostic"] },
  duplicateRolloutFiles: {
    family: "reading",
    readBy: ["diagnostic"],
    note: "Codex only: rollout files skipped because the same rollout sat under both sessions/ and archived_sessions/. One copy is read; the other would have counted its prompts and tool calls twice."
  },
  unparsedLines: { family: "reading", readBy: ["diagnostic"] },
  unreadableChatSessionFiles: { family: "reading", readBy: ["diagnostic"] },
  unreadableHistoryFiles: { family: "reading", readBy: ["diagnostic"] },
  unreadableRolloutFiles: {
    family: "reading",
    readBy: ["diagnostic"],
    note: "Codex only: rollout files the extractor meant to read and could not open. Summed into the import's read-failure warning, so a store that is partly unreadable says so rather than reporting a short window as the whole."
  },
  unrecognisedChatSessionFiles: { family: "reading", readBy: ["diagnostic"] }
} as const satisfies Record<string, MetricKeySpec>;

/** Every key an extractor may place in `metrics{}`. Anything else is a
 * compile error — which is the whole point. */
export type MetricKey = keyof typeof METRIC_KEYS;

/** The value shape of `metrics{}`: flat, bucketed, never free text. */
export type MetricValue = number | string | boolean;

/**
 * Keys that are read on the machine and never sent. `ship.ts` filters on this
 * list, so declaring `family: "local"` is what keeps a key off the wire. A
 * `local` key names no backend reader: there is nothing there to read.
 */
export function localMetricKeys(): ReadonlySet<MetricKey> {
  return new Set(
    (Object.entries(METRIC_KEYS) as Array<[MetricKey, MetricKeySpec]>)
      .filter(([, spec]) => spec.family === "local")
      .map(([key]) => key)
  );
}

/** Keys a server-side reader resolves, with the spellings it accepts. */
export function backendMetricKeys(): ReadonlyArray<readonly [MetricKey, readonly string[]]> {
  return (Object.entries(METRIC_KEYS) as Array<[MetricKey, MetricKeySpec]>)
    .filter(([, spec]) => spec.readBy.includes("backend"))
    .map(([key, spec]) => [key, spec.backendAliases ?? [key]] as const);
}
