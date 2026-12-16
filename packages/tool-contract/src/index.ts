/**
 * Canonical Ascenda tool telemetry contract.
 * Mirrors api-docs/TOOL_PAIRING_API_REFERENCE.md — change that document first.
 */

export type PairingSessionStatus = "pending" | "paired" | "expired" | "cancelled";

export type PairingSessionResponse = {
  pairingSessionId: string;
  code: string;
  deviceCode: string;
  secret?: string;
  qrUrl: string;
  expiresAt: string;
  /**
   * Present only when the create request carried `orgJoinCode` and the server
   * took it. A server that doesn't know the field leaves it out, and that
   * absence is how a client tells the pairing carries no join.
   */
  studyJoin?: PairingStudyJoinPreview;
};

/** What the person is about to be asked to join, as the create call echoes it. */
export type PairingStudyJoinPreview = {
  organisationName: string;
  mode: StudyJoinMode;
  windowStartUtc: string;
  windowEndUtc: string;
  /** See {@link StudyJoinStartResponse.optionalImportStores}. */
  optionalImportStores?: HistoryImportStore[];
};

/**
 * The join riding on a pairing session, read from the pairing status poll.
 * Same fields as the join session's own status plus what the person agreed
 * to. Absent when the pairing carries no join.
 */
export type PairingStudyJoinStatus = {
  joinSessionId: string;
  status: StudyJoinSessionStatus;
  organisationName: string;
  studyKind: string;
  mode: StudyJoinMode;
  windowStartUtc: string;
  windowEndUtc: string;
  granted: StudyJoinGrant[] | null;
  refusedReason: StudyJoinRefusedReason | null;
  /** See {@link StudyJoinStatusResponse.importStores}. */
  importStores?: HistoryImportStore[] | null;
};

export type PairingStatusResponse = {
  status: PairingSessionStatus;
  toolInstallationId: string | null;
  eventWriteToken: string | null;
  pairedAt: string | null;
  studyJoin?: PairingStudyJoinStatus;
};

export type RenewToolTokenResponse = {
  eventWriteToken: string;
  expiresAt: string;
};

/**
 * `join` on the command line: an organisation's study, joined in Report
 * mode. `report` is the only mode the CLI offers — a full Study mode needs a
 * signed-in surface (the Ascenda app), the same way a person, never a
 * script, confirms a tool pairing. `study` is refused by the start door.
 */
export type StudyJoinMode = "report";

/**
 * A grant as the wire names it — a stable numeric `code` plus the backend's
 * own internal `name`. Neither is display text: `join` renders its own
 * sentence per `code`, with `name` humanised as a fallback for a code it
 * does not yet recognise, so a grant is never hidden for being unfamiliar.
 */
export type StudyJoinGrant = { code: number; name: string };

/**
 * A history-import store a grant can name. Only `git` is offered as a
 * choice today; it ships on the wire as source `code_forge`. Typed as
 * string too, so a store this list hasn't caught up to still parses.
 */
export type HistoryImportStore = "git" | (string & {});

export type StudyJoinStartResponse = {
  joinSessionId: string;
  /** What a person types into the app to confirm. */
  deviceCode: string;
  expiresAt: string;
  organisationName: string;
  /** An internal kind name (e.g. `Report30`), not display text — `join` translates it. */
  studyKind: string;
  windowStartUtc: string;
  windowEndUtc: string;
  /** Every grant Report mode carries, in display order. */
  grants: StudyJoinGrant[];
  /**
   * Stores the confirming page offers as an unticked checkbox. Present only
   * when the history import is part of this join. The person chooses on the
   * page, which sends `includeGit` with its confirm; a CLI never sends it.
   */
  optionalImportStores?: HistoryImportStore[];
};

export type StudyJoinSessionStatus = "pending" | "confirmed" | "expired" | "refused";

/**
 * `grant_failed` is a `refused` that still carries a `granted` list: the
 * confirming step can fail partway through, after some grants already
 * landed, and that partial list is real and active even though the join as
 * a whole did not complete. It is not a success, but it is not "nothing
 * happened" either — a client must show what is actually granted here, not
 * only the ones that succeeded outright.
 *
 * `declined` is the person answering no on the confirming surface, never
 * reaching the CLI at all. `not_enrolled` is the join not being able to
 * enrol them in the study, distinct from `withdrawn` (an existing
 * participant who left) even though both mean "not a member" from the
 * outside.
 */
export type StudyJoinRefusedReason = "study_no_longer_live" | "withdrawn" | "grant_failed" | "declined" | "not_enrolled";

export type StudyJoinStatusResponse = {
  status: StudyJoinSessionStatus;
  /**
   * The list actually granted, read back from what is truly active — never
   * a mirror of what `grants` on the start response showed. On `confirmed`
   * this can be a genuine subset of that list (a grant attempt can fail
   * without failing the whole join), so a caller must render this list
   * alone and never fall back to the start response's.
   *
   * Not confined to `confirmed`: a `refused` with `refusedReason ===
   * "grant_failed"` can also carry a non-null, non-empty list — whatever
   * grants landed before the failure that refused the rest of the join.
   * Null on `pending`, `expired`, and a `refused` with any other reason.
   */
  granted: StudyJoinGrant[] | null;
  /** Present only on `refused`; `expired` carries no reason of its own. */
  refusedReason: StudyJoinRefusedReason | null;
  /**
   * The stores the person's active history-import grant covers. Contains
   * `git` if and only if git is granted. It reads the account's grant, not
   * this session's checkbox, so someone who granted git elsewhere sees it
   * here too. Null or absent when there is no history-import grant.
   */
  importStores?: HistoryImportStore[] | null;
};

export type ConnectedTool = {
  toolInstallationId: string;
  toolType: string;
  displayName: string | null;
  pairedAt: string | null;
  lastSeenAt: string | null;
};

/**
 * `semantic_work_signals` is its own scope, not a variant of `ide_telemetry`.
 * The events it gates are content-derived even though no raw content ever
 * leaves the host: the classification (goal_drift, approach_churn, ...) is
 * produced by reading the prompt/tool stream, which `ide_telemetry`'s
 * lifecycle events (tool calls, file writes, compaction) never require.
 * Default off; a user consenting to `ide_telemetry` has not consented to this.
 */
/**
 * `historical_import` is its own scope for the same reason, one step further out.
 * Every other scope here is prospective — from now on, as you work, this tool
 * reports what it sees. A retrospective import is a different act on a different
 * corpus: months of past sessions the person already lived, written before they
 * had heard of us, in stores they may have assumed nobody would ever read.
 * Agreeing that a tool may watch you going forward is not agreeing it may go
 * back. Default off, and the backend enforces it on the event's *provenance*
 * (`historical_direct` / `historical_derived` / `historical_unparsed`), not on
 * this string — a client that keeps sending `ide_telemetry` over backdated
 * events is rejected regardless of what it claims.
 */
export type ToolConsentScope = "ide_telemetry" | "workflow_telemetry" | "subjective_checkins" | "semantic_work_signals" | "historical_import";

/**
 * The sources a paired client may put on the wire.
 *
 * Declared as a runtime array with the type derived from it, rather than as a
 * union with a hand-kept array beside it. A type alone cannot be pinned against
 * the vendored contract — types are erased before the test runs — and the
 * moment the list exists twice it can disagree with itself. `code_forge` is the
 * standing reminder: `ascenda-github-collector` sent it for months while the
 * backend's `KnownSources` never listed it, harmless only by accident.
 */
export const ASCENDA_TELEMETRY_SOURCES = [
  "vscode_extension",
  "cursor_mcp",
  "claude_code",
  "copilot_otel",
  "cli_agent",
  "mcp_server",
  "activity_signals",
  "code_forge"
] as const;

export type AscendaTelemetrySource = (typeof ASCENDA_TELEMETRY_SOURCES)[number];

/**
 * The tool types a paired client may register under.
 *
 * This vocabulary had no TypeScript home at all until now — `ConnectedTool.toolType`
 * is a bare `string`, and each hook package spells its own `ASCENDA_TOOL_TYPE`
 * literal. `ascenda-dev-server` kept the only list, and it had already drifted:
 * it omitted `github_collector`, so the dev server answered a real
 * `ascenda-github-collector` pairing with `unknown_tool_type`. That is the
 * v1-covered-eventTypes-only hole one level over, which is why v2 pins all three.
 */
export const ASCENDA_TOOL_TYPES = [
  "vscode_extension",
  "cursor_mcp",
  "claude_code",
  "copilot_otel",
  "cli_agent",
  "mcp_server",
  "github_collector",
  "other"
] as const;

export type AscendaToolType = (typeof ASCENDA_TOOL_TYPES)[number];

/**
 * What an active-time figure is a measurement **of**.
 *
 * A different kind of vocabulary from the three above: those pin what a paired
 * client may put on the wire, this names what a computed figure reports. Nothing
 * here is ever sent by a client, which is why it is vendored from its own
 * contract file rather than added to `tool-telemetry-contract.v2.json`.
 *
 * **This is the axis that decides comparability, and it is not the gap.**
 * `activeGapMinutes` says how a figure was cut, not what was cut. `coverage` and
 * `block_coverage` share a gap on the backend and are still incomparable;
 * `hands_on` is cut at 5 here and 30 there and is still the same quantity on a
 * different corpus. So the gap is deliberately not folded into the identity.
 *
 * **`_agent_hours` is a quantity, not a presentation.** The contract's own
 * comment says so — both quantities are real; only the union is elapsed time —
 * and an earlier four-name vocabulary had no name for the summed form. That
 * omission covered the two figures in this repo that most need telling apart:
 * `Project.handsOnMinutes` is summed across sessions (several times wall clock
 * whenever sessions overlap) and `Project.elapsed.handsOnMinutes` is unioned,
 * one nesting level apart under one spelling.
 *
 * Declared as a runtime array with the type derived from it, for the reason
 * `ASCENDA_TELEMETRY_SOURCES` gives: a type alone cannot be pinned against the
 * vendored contract, and a list that exists twice can disagree with itself.
 *
 * **The backend owns the contract file**; `contracts/active-time-quantities.v1.json`
 * here is a vendored copy, exactly as the wire contract is. It briefly was not:
 * the vocabulary first shipped on the backend with no file to copy, this package wrote its own, and the two
 * disagreed within the hour — four names against six.
 */
export const ASCENDA_ACTIVE_TIME_QUANTITIES = [
  "coverage",
  "hands_on",
  "supervising",
  "block_coverage",
  "hands_on_agent_hours",
  "supervising_agent_hours"
] as const;

export type AscendaActiveTimeQuantity = (typeof ASCENDA_ACTIVE_TIME_QUANTITIES)[number];

/**
 * Which quantities are elapsed time, and which are summed agent-hours.
 *
 * A surface that quotes a summed figure as "where your week went" is the defect
 * this split exists to prevent: sessions overlap, so the sums can exceed the
 * wall clock of the period they describe several times over.
 */
export const ASCENDA_ELAPSED_QUANTITIES: Readonly<Record<AscendaActiveTimeQuantity, boolean>> = {
  coverage: true,
  hands_on: true,
  supervising: true,
  block_coverage: true,
  hands_on_agent_hours: false,
  supervising_agent_hours: false
};

/**
 * Pairs that partition the same spans, and the quantity their total is.
 *
 * The one legal cross-quantity addition. `ProjectElapsedActive` has always
 * documented this pair as "disjoint, and their sum is elapsed active time, not a
 * double count", and the backend splits the same way: each gap-split span is
 * assigned entirely to one side.
 */
const DISJOINT_HALVES: ReadonlyArray<
  readonly [AscendaActiveTimeQuantity, AscendaActiveTimeQuantity, AscendaActiveTimeQuantity]
> = [
  ["hands_on", "supervising", "coverage"],
  ["supervising", "hands_on", "coverage"]
];

/**
 * Adds two halves that partition the same spans, returning the quantity their
 * total actually is.
 *
 * The summed pair is disjoint too, but total agent-hours has no declared name,
 * so that addition stays refused rather than producing a figure no quantity
 * describes.
 */
export function combineDisjointHalves(
  left: number,
  leftQuantity: AscendaActiveTimeQuantity,
  right: number,
  rightQuantity: AscendaActiveTimeQuantity
): { total: number; quantity: AscendaActiveTimeQuantity } {
  const pair = DISJOINT_HALVES.find(([a, b]) => a === leftQuantity && b === rightQuantity);
  if (!pair) {
    throw new Error(
      `'combine-disjoint' combines active-time quantities '${leftQuantity}' and ` +
        `'${rightQuantity}', which do not partition a common whole.`
    );
  }
  return { total: left + right, quantity: pair[2] };
}

/**
 * Throws unless two figures report the same quantity.
 *
 * **Two things this must not reject.** Division across a concurrency pair is
 * exactly `meanConcurrency`, so never route it through here. And `hands_on` plus
 * `supervising` is a legal addition whose total is `coverage` — use
 * {@link combineDisjointHalves}, which names the result. What is forbidden is
 * *rendering* that total as attention: "you spent 22 minutes" collapses 5 of
 * typing and 17 of an agent running, which is a claim about presentation that no
 * arithmetic guard can see.
 */
export function requireComparableQuantities(
  left: AscendaActiveTimeQuantity,
  right: AscendaActiveTimeQuantity,
  operation: string
): void {
  if (left !== right) {
    throw new Error(
      `'${operation}' combines active-time quantities '${left}' and '${right}', which ` +
        `measure different things. See docs/ACTIVE_TIME.md, 'The quantity is the label, not the gap'.`
    );
  }
}

/**
 * Canonical catalog only — unknown types classify as unclassified on the backend.
 *
 * The six types from `approach_churn_detected` onward are semantic: nobody can
 * derive them from a single deterministic host event the way `tool_failure` or
 * `context_compression_auto` are derived. They come from an agent skill reading
 * the interaction, not from a hook. See `SEMANTIC_WORK_SIGNAL_EVENT_TYPES` —
 * that list, not this comment, is the source of truth a validator or a skill
 * package should import.
 */
export type AscendaTelemetryEventType =
  | "create_focus_session"
  | "ai_prompt_submitted"
  | "ai_generation_completed"
  | "ai_file_write"
  | "ai_file_edit"
  | "editor_verification_activity"
  | "compile_diagnostic"
  | "editor_correction_activity"
  | "ai_correction_prompt"
  | "supervis_meeting_load"
  | "ai_tool_call_started"
  | "ai_tool_call_completed"
  | "ai_tool_call_failed"
  | "ai_turn_completed"
  | "ai_turn_halted"
  | "subagent_started"
  | "subagent_stopped"
  | "supervision_interruption"
  | "supervision_wait_ended"
  | "background_task_ended"
  | "permission_requested"
  | "permission_denied"
  | "context_pressure_high"
  | "agent_loop_long"
  | "after_hours_ai_session"
  | "compile_error"
  | "tool_failure"
  | "recovery_offline_period"
  | "context_compression_manual"
  | "context_compression_auto"
  | "editor_activity"
  | "approach_churn_detected"
  | "goal_drift_detected"
  | "progress_stalled"
  | "progress_recovered"
  | "session_intention_declared"
  | "scope_change_declared"
  | "review_requested_of_me"
  | "review_given"
  | "pull_request_opened"
  | "pull_request_closed"
  | "pull_request_merged";

/**
 * The semantic subset of {@link AscendaTelemetryEventType} — agent-observed
 * patterns rather than host lifecycle events. A consumer needs exactly one
 * place to ask "is this one of those", so this is it: the skill package (A2)
 * gates emission on it, and backend ingestion (B4) validates against it rather
 * than each maintaining its own copy of the six strings.
 */
export const SEMANTIC_WORK_SIGNAL_EVENT_TYPES: readonly AscendaTelemetryEventType[] = [
  "approach_churn_detected",
  "goal_drift_detected",
  "progress_stalled",
  "progress_recovered",
  "session_intention_declared",
  "scope_change_declared"
];

/**
 * Collaboration events, emitted by a code-forge collector rather than a host
 * hook.
 *
 * **Strictly first-person.** Every one of these describes something the
 * installing user did or had asked of them. No event in this set carries
 * another person's identity, and none is emitted on behalf of a third party —
 * "who reviews for whom" is a picture of a team, and assembling it from
 * individual telemetry is how a wellbeing rail turns into a management tool.
 * Concentration of checking load therefore shows up where it belongs: in one
 * person's own supervision share, and in cohort aggregates that the org rail
 * already suppresses below its minimum.
 *
 * Withdrawal — reviewing *less*, contributing *less* — is deliberately not
 * derivable from this set and must never be inferred from it. A quiet week has
 * too many innocent explanations, and the report is explicit that withdrawal is
 * never to be machine-interpreted.
 */
export const COLLABORATION_EVENT_TYPES: readonly AscendaTelemetryEventType[] = [
  "review_requested_of_me",
  "review_given",
  "pull_request_opened",
  "pull_request_closed",
  "pull_request_merged"
];

export type AscendaSeverity = "low" | "medium" | "high" | "critical";
export type AscendaPrivacyMode = "metadata_only" | "content_opt_in";
export type DurationBucket = "0-1m" | "1-5m" | "5-10m" | "10-30m" | "30-60m" | "60m+";
export type LinesChangedBucket = "0" | "1-10" | "10-50" | "50-200" | "200+";
/** A prompt's length in four rough steps: up to 280 characters, 2,000, 8,000, and longer. */
export type PromptSizeBucket = "s" | "m" | "l" | "xl";
export type CommandClass = "test" | "lint" | "typecheck" | "build" | "run" | "git" | "install" | "unknown";
/**
 * What a command left running in the background was there to wait for:
 * checks on this machine, a CI run elsewhere, a pull request merging, or
 * anything else.
 */
export type BackgroundKind = "local_checks" | "ci" | "merge" | "other";

export type CommandOutcome = "success" | "failure" | "cancelled" | "unknown";

/**
 * What a git command did. `commit` and `push` are the two the backend turns
 * into work boundaries; `revert`, `reset_hard` and `restore` are rework — work
 * produced and then undone. `amend` is neither: it rewrites a commit that
 * already counted, so treating it as a fresh boundary would double-count the
 * same work.
 */
export type GitAction = "commit" | "push" | "amend" | "revert" | "reset_hard" | "restore";

/**
 * A piece of work reaching its own end — a ticket closing, a PR merging —
 * as distinct from the keystroke-scale boundaries `GitAction` records.
 *
 * The distinction is the point. Commits and pushes happen many times inside
 * one piece of work; a milestone happens when the work itself is done, which
 * is the rhythm a review should follow (Hamada's §5.3 note on the Dark Flow
 * report: *"a review at the end of a 'ticket' or 'project' so the app becomes
 * part of their iterative self improvement as their work rolls on from task to
 * task"*). A calendar review asks at a time that suits the app; a milestone
 * review asks at a moment that already means something to the person.
 *
 * Deliberately narrow. `git merge` is **not** classified: `git merge
 * origin/main` is a sync and `git merge feature-x` is an integration, and the
 * command string cannot reliably tell them apart — a classifier that guessed
 * would fire a debrief invitation every time somebody pulled upstream, which
 * is exactly the nag this is trying not to be.
 */
export type WorkMilestoneKind = "pr_merged" | "pr_opened" | "issue_closed";

/**
 * That a command was a code review, and which kind: `agent_review` is an agent
 * CLI's own review subcommand, `pr_review` is a pull request review submitted
 * from a shell. Never what was reviewed or found.
 */
export type ReviewAction = "agent_review" | "pr_review";

/**
 * How a pull request review ended, in the forge's own words. Separate from
 * {@link CommandOutcome}, which can't tell "asked for changes" from
 * "commented". `unknown` is a state that arrived and isn't on this list. It
 * says what the reviewer decided, never whether they were right.
 */
export type ReviewOutcome = "approved" | "changes_requested" | "commented" | "unknown";
export type PromptClass = "creation" | "verification" | "correction" | "debugging" | "planning" | "unknown";

/**
 * The permission posture the runtime reported when an event happened —
 * **upstream's own word, snake-cased, and nothing else**.
 *
 * **This vocabulary mirrors the runtime's; it is deliberately not ours.**
 * Claude Code's `permission_mode` has six documented values (`default`,
 * `plan`, `acceptEdits`, `auto`, `dontAsk`, `bypassPermissions`, checked 28
 * Aug 2026). Each takes exactly one token here, and the only transformation
 * applied is snake-casing — so the wire vocabulary is auditable against
 * Anthropic's published reference with no translation table in between, and
 * nobody has to defend a word upstream does not use.
 *
 * Codex, checked the same day against its generated wire schemas, sends the
 * same field with five of those six values (no `auto`) — so mirroring means
 * both collectors land on the same tokens without either being translated to
 * the other. That is worth more than a shared invented vocabulary would be:
 * where the two runtimes agree, the wire shows it as agreement, and where they
 * diverge, the wire shows that too instead of hiding it inside a rung.
 * Near-identical today, and nothing guarantees they stay in step. The VS Code
 * extension has no equivalent at all and omits the key; its events are a
 * person's saves and terminal commands, not agent actions under an approval
 * posture.
 *
 * **Granular at capture, coarse at read — never the reverse.** An earlier
 * draft of this type was a five-rung posture ladder
 * (`planning`/`supervised`/`edits_auto`/`delegated`/`unsupervised`) that
 * collapsed `auto` and `dontAsk` into one token. That coarsening is not
 * injective, and this corpus is effectively immutable — `ToolTelemetryEvents`
 * has no retention window and no erasure pathway, and imported rows are never
 * rewritten — so collapsing at capture is indistinguishable from discarding,
 * and it is the one decision here that cannot be revisited. A reader can
 * always coarsen; no reader can un-collapse. The ladder survives as
 * `autonomyBand` in `@ascenda-one/tool-kit`, derived from the stored token at
 * read time, where changing our mind costs a query rewrite rather than a lost
 * year.
 *
 * The values, most supervised first:
 *
 * - `plan`               — nothing executes; the human is deciding before
 *                          work starts.
 * - `default`            — every action is approved one at a time. This is
 *                          the mode the UI labels *Manual*; it never arrives
 *                          on the wire as `"manual"`, and a mapping written
 *                          from the UI's vocabulary would miss the single
 *                          most common posture entirely.
 * - `accept_edits`       — file edits apply without asking; commands still
 *                          ask (upstream `acceptEdits`).
 * - `auto`               — actions proceed without per-action approval, with
 *                          the permission rules still applying.
 * - `dont_ask`           — as `auto`, reached by the user declining to be
 *                          asked again (upstream `dontAsk`). Whether these
 *                          two are one posture or two is a *reader's*
 *                          question, and it stays answerable because both
 *                          tokens are on the wire.
 * - `bypass_permissions` — permission checks bypassed entirely (upstream
 *                          `bypassPermissions`).
 * - `unknown`            — a value the collector did not recognise.
 *
 * **Every mapping onto this type must be a total function**: an unrecognised
 * runtime value becomes `unknown` and is still sent, because "a posture we
 * have not seen before" is a fact worth having and a dropped field is not.
 * Note what that buys `default`: since the fallback is `unknown`, `default`
 * cannot appear on the wire unless upstream actually sent it, so a reader can
 * never mistake a recorded posture for a fallback that ran. That is the whole
 * reason the token is safe to mirror.
 *
 * Absence is not `unknown`: a collector that cannot see a posture at all omits
 * the key, so "this runtime has no such concept" stays distinguishable from
 * "this runtime grew a mode we have not mapped yet".
 *
 * `auto` also appears in `trigger`, with a different meaning (*what initiated
 * this event*). Accepted, not accidental: the keys are namespaced, meaning is
 * per key, and the alternative was inventing a word upstream does not use. It
 * is a trap only for a query that reads values rather than pairs, and it is
 * named here rather than discovered in a dashboard.
 *
 * Live-only by nature. Transcripts do not reliably record permission state, so
 * unlike model mix or token counts this cannot be recovered by a later import
 * — every day it is uncaptured is a day that is simply gone.
 */
export type AutonomyMode =
  | "default"
  | "plan"
  | "accept_edits"
  | "auto"
  | "dont_ask"
  | "bypass_permissions"
  | "unknown";

/**
 * Which model did the work, at vendor:tier grain and never as a raw id.
 *
 * Coarse on purpose. A raw model string (`claude-opus-5`,
 * `claude-haiku-4-5-20251001`, `us.anthropic.claude-…-v1:0`) carries a dated
 * build and a deployment surface, changes on Anthropic's release cadence
 * rather than ours, and would make every norm table re-bucket itself on a
 * point release. The tier is the part that predicts behaviour, and it is the
 * part a norm table needs: pooling an autocomplete user with an agent-fleet
 * user is wrong for both, and 10.6 tool-calls-per-prompt is a model-dependent
 * number being reported as a universal one.
 *
 * Coarse, but never coarser than the string allowed. The raw identifier
 * travels beside this on {@link AscendaEventMetadata.modelId}, so the
 * coarsening is recoverable rather than destructive — a class is a reading
 * convenience, not the record.
 *
 * As with {@link AutonomyMode}, the mapping must be total — an unrecognised
 * identifier becomes an `unknown` rather than vanishing, so a new tier shows
 * up as a visible bump instead of a quiet hole in the mix.
 *
 * **Partial recognition degrades to the vendor, not to nothing.** An
 * Anthropic model whose tier we have not mapped is `anthropic:unknown`, never
 * bare `unknown`. Bare `unknown` is reserved for a string whose *vendor* could
 * not be read either — `<synthetic>`, a number from an unityped store, a
 * genuine surprise.
 *
 * **`router:auto` is a fourth state, and it is a positive fact.** Copilot and
 * Cursor both let a person delegate the choice, and their stores then record
 * the delegation (`copilot/auto`, `default`) instead of whichever model served
 * the turn. A real model ran; its identity was never written down. That is not
 * a vendor we failed to read, so it is not bare `unknown` — reporting it there
 * would put a quarter of the VS Code corpus in the same bucket as a garbage
 * string. It is not absence either: something WAS selected. `router` sits in
 * the vendor slot because the router is the only party the id names. The classifier therefore reads vendor and tier as two
 * separate steps: coarsening `anthropic:unknown` to `unknown` later is free,
 * and inventing the vendor back is impossible. Tiers churn on a release
 * cadence; vendors persist, and vendor-mix-over-time is the reading this field
 * exists to serve.
 *
 * **Vendor is who trained the model.** DeepSeek, Alibaba (Qwen), Moonshot
 * (Kimi), Zhipu (GLM), MiniMax, Mistral and Meta (Llama) joined in November
 * 2026, each as `<vendor>:unknown` only: their tier names churn fast and a
 * vendor comparison needs the vendor, not the tier. Who served the model
 * (Bedrock, Vertex, a gateway, a laptop) is a separate fact, carried as
 * {@link ModelRoute}. A local runtime named in the id is the exception and
 * files as `local:on_device`, because there the place it ran is the larger
 * difference.
 *
 * Not uniform across collectors. Claude Code reports a model on
 * `SessionStart` only, and not always (it is omitted after `/clear` and on
 * conversation recovery). Codex puts a slug on every hook payload, Cursor
 * documents `model_id`, and Windsurf a picker label; those adapters send the
 * pair on the opening event and again when it changes. The VS Code extension,
 * Copilot CLI and Gemini CLI's registered hooks carry no model. So absence is
 * normal, and no surface may treat a missing `modelClass` as an anomaly.
 */
export type ModelClass =
  | "anthropic:opus"
  | "anthropic:sonnet"
  | "anthropic:haiku"
  | "anthropic:fable"
  | "anthropic:unknown"
  | "openai:gpt"
  | "openai:unknown"
  | "google:gemini"
  | "google:unknown"
  | "xai:grok"
  | "xai:unknown"
  | "deepseek:unknown"
  | "alibaba:unknown"
  | "moonshot:unknown"
  | "zhipu:unknown"
  | "minimax:unknown"
  | "mistral:unknown"
  | "meta:unknown"
  | "local:on_device"
  | "local:unknown"
  | "router:auto"
  | "unknown";

/**
 * How hard the agent was asked to think, as a small fixed bucket. The raw
 * string sits beside it as {@link AscendaEventMetadata.effortLevel}; the class
 * is a reading of that string, made by `classifyEffortClass` in tool-kit for
 * both the live hooks and the importer.
 *
 * `xhigh` is its own bucket because Claude Code writes it: roughly 1,300
 * transcript lines on one machine's store carried it in November 2026, beside
 * `low`, `medium` and `high`. `max` is reserved for the top setting by that
 * name. Codex's `minimal` and `none` read as `low`.
 *
 * `unknown` means a level was reported and it isn't one we've mapped. A
 * missing level is a missing key, never `unknown` and never `medium`: older
 * Claude Code builds don't write the field at all.
 */
export type EffortClass = "low" | "medium" | "high" | "xhigh" | "max" | "unknown";

/**
 * Who served the model, as one word: the vendor's own API (`direct`), a cloud
 * platform (`bedrock`, `vertex`, `azure`), a model gateway or router
 * (`gateway`), an endpoint someone configured themselves (`custom_endpoint`),
 * or a runtime on the machine (`local`). Separate from {@link ModelClass},
 * which says who trained it.
 *
 * Coarse by rule, and closed. It never carries a URL, host, region, account,
 * deployment or provider name, in any part: the collectors read only whether a
 * setting is present, a fixed prefix on the slug, or a built-in provider id,
 * and map that onto this list. A provider name that isn't built in is
 * `custom_endpoint`, never itself. There is no country field anywhere, and
 * none is derived from this.
 *
 * Omitted when the route can't be read, never defaulted. See `modelRoute.ts`
 * in tool-kit for each reader.
 */
export type ModelRoute = "direct" | "bedrock" | "vertex" | "azure" | "gateway" | "custom_endpoint" | "local";

/**
 * Why an agent session ended, as the agent itself reported it. Claude Code's
 * `SessionEnd` hook documents five values, mirrored 1:1: `clear` (`/clear`),
 * `resume` (the session was suspended, to be resumed later), `logout`,
 * `prompt_input_exit` (the input stream closed) and `other`.
 *
 * `unknown` is not an upstream value. It marks a reason that was sent and not
 * recognised, so a new upstream value shows up as a rising `unknown` count
 * rather than being dropped. When the payload carries no reason, the key is
 * omitted.
 */
export type SessionEndReason =
  | "clear"
  | "resume"
  | "logout"
  | "prompt_input_exit"
  | "other"
  | "unknown";

/**
 * What kind of subagent ran, as a class and never as a name.
 *
 * Claude Code's `SubagentStart` and `SubagentStop` report `agent_type`, and
 * that field is open: besides the built-in agents it carries the `name` from a
 * person's own agent file, or a plugin-scoped `plugin:agent` identifier. A name
 * someone wrote can say what they work on, so it never leaves the machine.
 *
 * - The built-in agents are mirrored, snake-cased: `general_purpose`,
 *   `explore`, `plan`, `statusline_setup`, `claude_code_guide`.
 * - `plugin` is any `agent_type` containing a colon.
 * - `custom` is any other non-empty string. That includes a built-in agent
 *   Anthropic ships after this list was written, which reads as `custom` until
 *   it's added here. Adding one is a new token, not a change of meaning.
 * - `none` is an empty string. Upstream sends one on `SubagentStop` for its
 *   own internal agents (prompt suggestions, `/btw`) when the session has no
 *   `--agent`. Those have no matching start.
 * - `unknown` is a value that arrived and wasn't a string.
 *
 * When the payload carries no `agent_type` at all, the key is omitted.
 */
export type SubagentClass =
  | "general_purpose"
  | "explore"
  | "plan"
  | "statusline_setup"
  | "claude_code_guide"
  | "plugin"
  | "custom"
  | "none"
  | "unknown";

/**
 * What a person was told, as a property of the key itself.
 *
 * `metricKeys.ts` records who READS a key. This records who was TOLD about it,
 * which is the half nothing in this repo had. A key could be registered,
 * typed, resolved by a backend reader and shipped, and no test anywhere could
 * ask whether the person whose machine produced it had ever been told it
 * leaves — because no list of what leaves was ever a closed one.
 *
 * The collectors print a disclosure at pairing composed from these families
 * (`setupDisclosure.ts` in tool-kit holds the one spelling of each sentence).
 * Binding the family to the key here, rather than keeping a second list beside
 * the copy, is deliberate: the declaration site that already refuses an
 * unregistered key is the site that should refuse an undisclosed one.
 *
 * Two values are not families:
 *
 * - `transport` — says which install sent which batch under which consent, and
 *   nothing about how the work went. If it carries something about the work it
 *   is a family's problem, not this value's.
 * - `local` — read on the machine and never put on a wire event.
 *
 * Both require a written reason. Classifying a key is the point; the reason is
 * the artefact.
 */
export type DisclosureFamily =
  | "session"
  | "counts"
  | "tools"
  | "outcome"
  | "clock"
  | "repo"
  | "model"
  | "posture"
  | "git"
  | "edits"
  | "context"
  | "waiting"
  | "reading"
  | "subagents"
  | "forge"
  | "turns";

export type Disclosure = DisclosureFamily | "transport" | "local";

/**
 * The family each named metadata field belongs to, and the reason where it
 * belongs to none.
 *
 * Every entry of {@link EVENT_METADATA_FIELDS} appears here — pinned by
 * `eventMetadataFields.test.mjs`, so a field added to one and not the other
 * fails rather than defaulting to undisclosed.
 */
export const EVENT_METADATA_DISCLOSURE: Readonly<Record<string, Disclosure>> = {
  language: "edits",
  fileType: "edits",
  durationBucket: "session",
  tokenPressureBucket: "context",
  linesChangedBucket: "edits",
  commandClass: "counts",
  gitAction: "git",
  milestoneKind: "git",
  // That a review command ran, and a pull request review's verdict, each one
  // word from a closed list. Never what was reviewed or what it found.
  reviewAction: "git",
  reviewOutcome: "git",
  branchHash: "repo",
  accountKey: "session",
  repoKey: "forge",
  headRepoKey: "forge",
  prCreatedAt: "git",
  prClosedAt: "git",
  prMergedAt: "git",
  branchKey: "forge",
  promptId: "turns",
  autonomyMode: "posture",
  modelClass: "model",
  modelId: "model",
  // The effort setting is a model setting, so it shares the model family:
  // the same consent covers it, and the pairing sentence names it.
  effortLevel: "model",
  effortClass: "model",
  // Who served the model, one word from a closed list. Never a host.
  modelRoute: "model",
  userModified: "edits",
  outcome: "outcome",
  trigger: "outcome",
  promptClass: "counts",
  // One letter for how long the prompt was, worked out on this machine.
  // Never the text or its length.
  promptSizeBucket: "counts",
  reason: "outcome",
  afterHours: "clock",
  activity: "counts",
  // One constant word, from the agent itself. The session sentence names it.
  sessionEndReason: "session",
  interruptionKind: "waiting",
  waitMs: "waiting",
  waitEndedBy: "waiting",
  waitConfidence: "waiting",
  // What a background command was for, one word from a closed list, and how
  // long it ran. Never the command.
  backgroundKind: "waiting",
  runMs: "waiting",
  // How a turn ended: one word for why it stopped early, when a usage limit
  // lifts, and how many background tasks were still running. The session
  // sentence names all three.
  errorKind: "session",
  resumesAt: "session",
  backgroundTasks: "session",
  // Claude Code's own opaque id for one subagent, and the class it belongs
  // to. Never the agent's name or anything it was asked.
  subagentId: "subagents",
  subagentClass: "subagents",
  // Free text by type, and written by no hook mapper — the IDE extension's
  // test signal is the only producer. The setup disclosure's third refusal
  // line says as much, and tool-kit's guard test fails if a mapper starts.
  message: "counts",
  host: "session",
  // One constant word from the host's own environment: this machine, or a
  // hosted session. The session sentence names it.
  runtime: "session",
  toolName: "tools",
  simulated: "transport",
  relatedEventType: "transport",
  skillVersion: "transport",
  // A hash computed before it reaches any collector; the task itself is never
  // seen by this code, so there is nothing about the work here to disclose.
  taskFingerprint: "transport",
  importKey: "transport",
  extractionId: "transport",
  importSchema: "transport",
  // A whole number naming which rung of a store's extractor produced the row.
  // Says nothing about the work itself.
  extractorRevision: "transport",
  // The version of the Ascenda collector that sent this event. Names the
  // build, and nothing about the work it observed.
  collectorVersion: "transport",
  // The operating system the collector runs on, from a closed list. Names
  // the machine's system, and nothing about the work it observed.
  collectorPlatform: "transport"
};

export type AscendaEventMetadata = Record<string, string | number | boolean | null | undefined> & {
  language?: string | null;
  fileType?: string | null;
  durationBucket?: DurationBucket;
  tokenPressureBucket?: "low" | "medium" | "high" | "critical";
  linesChangedBucket?: LinesChangedBucket;
  commandClass?: CommandClass;

  /**
   * Set on a bash event whose command was a recognised git action. The backend
   * has read this key since the demand view shipped and, until the hooks began
   * sending it, nothing ever wrote it — so no user could produce a commit or
   * push boundary, and `commits_per_day` was unmeasurable for everyone.
   */
  gitAction?: GitAction;

  /** Set on a bash event whose command completed a piece of work (H1). */
  milestoneKind?: WorkMilestoneKind;

  /** Set on a shell event whose command was a code review and succeeded. */
  reviewAction?: ReviewAction;

  /**
   * The verdict of a pull request review: on `review_given`, and on a shell
   * event whose `reviewAction` is `pr_review` when a flag stated it. The same
   * review can arrive both ways, so a reader counts one source, never both.
   */
  reviewOutcome?: ReviewOutcome;

  /**
   * Machine-salted digest of the branch the work happened on — the same
   * salt, and the same derivation in tool-kit, that produces
   * {@link AscendaEventBody.workspaceHash} and
   * {@link AscendaEventBody.projectHash}. `refs/heads/feat/x` and `feat/x`
   * are one branch and hash alike; the ref prefix is stripped before hashing.
   *
   * Metadata rather than a top-level field on purpose. The two identifiers up
   * there answer "which repository"; this answers "which line of work inside
   * it", which is a property of the event, not of the install.
   *
   * A branch name is LOW ENTROPY — `main`, `develop`, a ticket slug — so this
   * digest is not a security boundary and must not be described as one. The
   * machine salt is what makes the input space unguessable, exactly as for the
   * workspace digest; what the digest buys is that a branch name never travels
   * as text while work can still be grouped by branch.
   *
   * Omitted, never blank and never a placeholder, whenever there is no branch
   * to name: a detached HEAD, a working directory in no checkout, or a salt
   * that cannot be read. A reader must treat absence as "no branch was
   * observable", not as a default branch — an empty string here would be a
   * value that groups, asserting a branch that does not exist.
   *
   * Two writers, one derivation: the live agent hooks read the checkout's own
   * `HEAD`, and the retrospective importer puts its captured branch name
   * through the identical function, so a historical row and a live row from
   * the same branch join. Imports shipped before this key used `gitBranchHash`
   * and hashed the branch string with no normalisation; those rows cannot be
   * re-keyed, so the older digest is registered as a local alias instead.
   */
  branchHash?: string;
  /**
   * Which Claude config folder and plan tier the session ran under: a
   * machine-salted digest, so two accounts on one machine stay apart. Never a
   * token, email or account id. Present on Claude Code events and imported
   * sessions; absent when no salt is readable.
   */
  accountKey?: string;

  /**
   * The repository this work was in, as the code-forge collector names it: the
   * 32-bit digest of the lowercased `owner/repo` read from the checkout's
   * `origin` (or `upstream`) remote. Unsalted, so a pull request event from the
   * forge collector carries the same value for the same repository.
   *
   * Omitted for a remote that isn't on github.com, a checkout with no remote,
   * and a machine that turned it off (`setup --no-repo-keys`). Absence means
   * "no key", never a default.
   */
  repoKey?: string;

  /**
   * On a pull request event from a fork: the key of the fork that holds the
   * head branch. A clone of the fork has the fork as `origin`, so its sessions
   * carry the fork's `repoKey`. Match a session against this when it is set
   * and against `repoKey` when it isn't. Omitted when the head repository is
   * the base repository, and when GitHub no longer has the fork.
   */
  headRepoKey?: string;

  /**
   * On a pull request event: when GitHub says the pull request was created,
   * closed and merged, as ISO 8601. A session joins the pull request when it
   * overlaps this window on the same branch. `prClosedAt` is set on closed
   * and merged events, `prMergedAt` on merged only.
   */
  prCreatedAt?: string;
  prClosedAt?: string;
  prMergedAt?: string;

  /**
   * The branch, as a 64-bit digest of `owner/repo` and the branch name, the
   * same recipe the forge collector uses for a pull request's head branch.
   * Per event, because a session can move between branches. Omitted on the
   * repository's default branch, which joins to nothing, and under every
   * condition `repoKey` is omitted. Low-entropy and unsalted: see
   * `forgeKeys.ts` in tool-kit for the trade-off.
   */
  branchKey?: string;

  /**
   * The agent's own opaque id for the prompt a turn answers, where it gives
   * one (Claude Code's `prompt_id`), so every event of one turn groups. Never
   * derived from the prompt's text.
   */
  promptId?: string;

  /**
   * The permission posture in force when this event happened, in upstream's
   * own vocabulary. Per event, not per session, because it is: the mode is
   * switched mid-session, and a session summarised by one posture would
   * average away the very transition this exists to see — approving every
   * step and reviewing after the fact are different qualities of demand, and
   * until now the record could not tell them apart at all.
   *
   * Sent on every event whose payload carries a posture. Omitted — never
   * `unknown` — where the runtime does not report one, so a collector without
   * the concept stays distinguishable from a value we failed to map. See
   * {@link AutonomyMode} for why an unmapped value must still be sent, and for
   * why no posture *band* is ever computed here rather than in a reader.
   */
  autonomyMode?: AutonomyMode;

  /**
   * Which model was in use, at vendor:tier grain. Sent on a session's opening
   * event and again on the first event after the model changes, never on
   * every event. Optional everywhere, so the absent case is normal rather
   * than an error.
   *
   * Without it, every per-person norm derived from live events pools models
   * that behave nothing alike and is wrong for each of them. The imported
   * corpus has carried the raw `primaryModel` since the first extractor; the
   * live stream, which costs roughly twenty times the storage, has carried
   * nothing. See {@link ModelClass}.
   *
   * Never sent alone, on either path. A live row carries
   * {@link AscendaEventMetadata.modelId}; an imported row carries
   * `primaryModel`. Either way the raw string that produced the class sits on
   * the same row, so a class is always re-derivable if the vocabulary changes
   * — which is the only reason coarsening at capture is defensible here at
   * all.
   *
   * Two writers now, one vocabulary. The retrospective importer also sets it,
   * on the same `create_focus_session` grain, by putting its already-captured
   * `primaryModel` through the identical `classifyModelClass` in tool-kit —
   * shared, not reimplemented, because a norm table pools live and historical
   * rows and a second classifier would drift into a population shift rather
   * than a visible bug.
   *
   * The two raw strings stay on **separate keys** and must never be merged:
   * `primaryModel` is the dominant model across a whole imported session,
   * `modelId` is the model at live session open. Same vocabulary for the
   * derived class, two different underlying measurements.
   */
  modelClass?: ModelClass;

  /**
   * The raw model identifier exactly as the payload reported it, trimmed and
   * not otherwise altered — `claude-opus-5`, `claude-haiku-4-5-20251001`,
   * `us.anthropic.claude-…-v1:0`, `<synthetic>`.
   *
   * Sent beside {@link AscendaEventMetadata.modelClass}, never instead of it,
   * and for the reason the class alone was not enough: a class is a lossy
   * derivation, and this corpus is append-only. When a vendor ships a tier we
   * have not mapped, a row holding only `anthropic:unknown` has lost which
   * model actually ran, permanently. Holding the slug makes the coarsening
   * injective in practice — the reading can be recomputed, so it can be
   * revised.
   *
   * **Not the same measurement as the importer's `primaryModel`, and
   * deliberately not the same key.** `primaryModel` is the *dominant* model
   * across a whole imported session, folded out of a transcript after the
   * fact. This is the model in use from the event it rides on until the next
   * `modelId` for the same session: the opening model, then one row per
   * switch where the payload reports the model. Two derivations under one key would fuse two different
   * things into one column, the same error as fusing provenances into one
   * rollup row, and no reader downstream could tell which it had.
   *
   * Sent at session open and on each change, so the cost is one field per
   * model a session used rather than per event. Omitted when the payload
   * reported no model at all.
   */
  modelId?: string;

  /**
   * The effort level exactly as the agent reported it, trimmed: `low`,
   * `medium`, `high`, `xhigh`, and whatever ships next. Claude Code puts it on
   * tool and turn hook payloads as `effort.level`, not on session start.
   *
   * Sent on the first mapped event that carries a level, usually
   * `ai_tool_call_started`, and again on the next mapped event after the level
   * changes, so a session that moves from
   * `medium` to `high` sends two values. Never on every event: the last level
   * sent for a session is kept in the hook state directory and compared.
   *
   * Always beside {@link AscendaEventMetadata.effortClass}, both keys or
   * neither, like the model pair. Omitted when the payload carried no effort,
   * which a reader must treat as unknown rather than as a default level.
   */
  effortLevel?: string;

  /**
   * The bucket for {@link AscendaEventMetadata.effortLevel}. See
   * {@link EffortClass}. The importer derives it from `primaryEffort` with the
   * same classifier.
   */
  effortClass?: EffortClass;

  /**
   * Who served the model, as one closed word. See {@link ModelRoute}. Sent
   * beside {@link AscendaEventMetadata.modelId}/`modelClass` on the events
   * that carry the model pair, and by the history import beside
   * `primaryModel`. Omitted when it couldn't be read.
   */
  modelRoute?: ModelRoute;

  /**
   * Whether the human had edited the file since the agent last wrote it, as
   * reported by an Edit-family `tool_response.userModified`. The one live
   * signal of *correction* rather than production: everything else on a file
   * event counts what the agent did, and none of it says whether a person then
   * had to go and fix it.
   *
   * Rides the existing `ai_file_edit` / `ai_file_write` events on purpose. A
   * correction is not a different kind of thing happening — it is a fact about
   * the write that just happened, the same reasoning that keeps `gitAction`
   * and `milestoneKind` off event types of their own.
   *
   * `false` is sent, not suppressed: without the negatives there is a
   * numerator and no denominator, and no rate can be computed. Absence still
   * means the payload said nothing.
   *
   * **Read the corpus before trusting a zero.** The import side records this
   * as `userModifiedEditCount` and had to document that Claude Code never sets
   * it true in transcripts, so a 0 there would have asserted "no AI edit was
   * ever corrected by hand" when it only meant the store never says so. If the
   * live field turns out to be inert in the same way, an all-`false` corpus is
   * evidence about the field, not about the work.
   */
  userModified?: boolean;
  outcome?: CommandOutcome;
  trigger?: "manual" | "auto" | "inferred";
  promptClass?: PromptClass;

  /**
   * How long the prompt was, as one of four letters from tool-kit's
   * `bucketPromptSize`: `s` up to 280 characters, `m` up to 2,000, `l` up to
   * 8,000, `xl` beyond. Set on `ai_prompt_submitted` by the hook adapters that
   * can see the prompt, from the same bucketer as the live bus `sizeBucket`,
   * so the server can tell a one-line nudge from a pasted spec. The text and
   * its exact length never leave the hook process. Omitted when the payload
   * carried no prompt.
   */
  promptSizeBucket?: PromptSizeBucket;
  reason?: "context_limit" | "repeated_reprompting" | "tool_failure" | "test_failure" | "manual_interrupt" | "after_hours" | "long_session" | "unknown";
  afterHours?: boolean;
  activity?: string;
  message?: string;
  host?: string;
  toolName?: string;

  /**
   * Where the agent itself ran: `local` on the person's own machine, `cloud`
   * in a hosted session the agent's vendor runs (Claude Code on the web, for
   * one). Stamped by an adapter that can tell, from the host's own
   * environment; omitted by one that cannot, so absence means "not
   * reported", never "local".
   *
   * It exists because the two are not interchangeable for a reader. A cloud
   * session's transcript never reaches the person's machine, so a history
   * import cannot see it, and the live hooks are the only record of it. A
   * reader comparing the two sources needs to know which rows only one of
   * them could ever have.
   */
  runtime?: "local" | "cloud";

  /**
   * Why the session ended, on the `recovery_offline_period` event with
   * `activity: "session_ended"`. Claude Code is the only collector that
   * reports a reason; the others send the end without one, and the key is
   * absent there. See {@link SessionEndReason}.
   *
   * Its own key rather than a value of `reason`: `reason` names why a risk
   * event fired, and a reader counting it by value shouldn't find `logout`
   * among `tool_failure` and `long_session`.
   */
  sessionEndReason?: SessionEndReason;

  /**
   * Which kind of wait an agent stopped on: `permission_request`,
   * `input_request` (the agent asked the person a question), `idle_prompt`,
   * `question` or `other`, and never anything else.
   *
   * `question` is a multiple-choice question the agent put to the person
   * through a tool (Claude Code's `AskUserQuestion`). That tool raises no
   * notification, so the value appears only on `supervision_wait_ended`,
   * timed from the tool's own start and finish hooks.
   *
   * The only payload field `supervision_interruption` carries. It was emitted
   * by the Claude Code and Codex mappers for months and registered in neither
   * this list nor the metric-key registry, so ingestion accepted it and no
   * reader resolved it — the same silent shape as a `metrics` key spelled the
   * way a host spells it rather than the way the reader does. Neither of those
   * two adapters had a wire-vocabulary guard, which is why nothing raised.
   *
   * The event row itself was always countable — `eventType` is an indexed
   * column, not metadata — so what was lost is the split between the three
   * labels. That matters more than it sounds: the v0.1.26 notes tell people
   * these notifications get reworded between releases, that an unrecognised
   * wording is reported as `other` rather than guessed at, and that "if that
   * share climbs, the labels need updating. It is meant to be visible." It was
   * visible to nobody. Registering the key here is what makes that sentence
   * true rather than aspirational.
   *
   * The notification's own wording is read on the machine to choose one of the
   * three labels and is then discarded; it never leaves the hook process.
   */
  interruptionKind?: "permission_request" | "input_request" | "idle_prompt" | "question" | "other";

  /**
   * On `supervision_wait_ended`: milliseconds from the wait opening to the
   * hook that answered it, as inferred on the machine. See
   * {@link waitConfidence} for how far to trust it.
   *
   * On `background_task_ended`: the part of {@link runMs} the session spent
   * idle with the task still running. Nobody was being waited for, so never
   * add it to the other. Tasks that overlap each count the same idle time.
   */
  waitMs?: number;

  /** On `background_task_ended`: what the command was there to wait for. */
  backgroundKind?: BackgroundKind;

  /** On `background_task_ended`: milliseconds from launch to finish. */
  runMs?: number;

  /**
   * On `ai_turn_halted`: why the turn stopped, from the payload's own error
   * field. `rate_limit` is a usage limit; anything else, a missing field
   * included, is `error`. The error message is never read for this.
   */
  errorKind?: "rate_limit" | "error";

  /**
   * On a rate-limited `ai_turn_halted`: when the limit lifts and the agent
   * will carry on by itself, in epoch seconds on the minute. Sent only when
   * the agent is set to continue at the limit and the reset is within six
   * hours; otherwise there is nothing to wait for and the key is absent.
   */
  resumesAt?: number;

  /**
   * On `ai_turn_completed`: background tasks (shells, subagents, monitors)
   * still running as the turn ended. While any run, the session hasn't
   * finished, whatever the turn says. Absent when the agent doesn't report
   * them, so a missing count is never read as zero.
   */
  backgroundTasks?: number;

  /** On `supervision_wait_ended`: which hook closed the wait. */
  waitEndedBy?: "tool_started" | "tool_finished" | "permission_denied" | "prompt_submitted";

  /**
   * On `supervision_wait_ended`: `inferred` is the time to the answering hook;
   * `lower_bound` means parallel requests were open and the person waited at
   * least this long; `upper_bound` means a new prompt closed it, which an
   * interrupt also looks like, so they waited at most this long.
   */
  waitConfidence?: "inferred" | "lower_bound" | "upper_bound";

  /**
   * Claude Code's `agent_id` for one subagent, as sent. On
   * `subagent_started` and `subagent_stopped`, and on any other event whose
   * hook fired inside that subagent (its tool calls, for one).
   *
   * Paired with the payload's `sessionId`, which is always the parent
   * session, this is what lets a reader count subagents running at once under
   * one session and across a person's day. A resumed subagent sends another
   * start under the same id, so a reader treats a start for an id already
   * open as a continuation, and a stop with no start (Claude Code's internal
   * agents) as no span at all.
   *
   * Omitted when the payload has no `agent_id`, or one that isn't a short
   * token of letters, digits, `-` and `_`. An id is generated by Claude Code;
   * a value of any other shape isn't one, and isn't sent.
   */
  subagentId?: string;

  /** What kind of subagent it was. See {@link SubagentClass}. */
  subagentClass?: SubagentClass;
  simulated?: boolean;
  relatedEventType?: string;

  /**
   * Required whenever `eventType` is in {@link SEMANTIC_WORK_SIGNAL_EVENT_TYPES}.
   * Emission depends on the model remembering to call the tool, which drifts
   * with every model or skill revision — without this, a jump in (or drop in)
   * a semantic event's rate is indistinguishable from an actual change in the
   * work. Backend ingestion (B4) is expected to reject a semantic event that
   * omits it; this package only documents the requirement, since the payload
   * shape here stays a flat bag rather than a discriminated union per type.
   */
  skillVersion?: string;

  /** Hashed, local-only task identifier — never raw task content. */
  taskFingerprint?: string;

  /**
   * Required whenever `provenance` is one of the historical classes. The stable
   * reference to the source record this event was reconstructed from — identical
   * on every re-run of the importer over the same records, and therefore the key
   * backend ingestion dedups on. Without it a second import run is
   * indistinguishable from a second span of work, and doubles the person's whole
   * historical baseline; ingestion rejects a historical event that omits it.
   *
   * Deliberately not `extractionId`, and not a composite with it: an extraction
   * id is minted per run, so a key including it would be unique on every run and
   * would dedup exactly nothing.
   */
  importKey?: string;

  /** Which import run produced this event. Provenance, never identity — see {@link importKey}. */
  extractionId?: string;

  /** Version of the normalized historical event shape the importer emitted. */
  importSchema?: number;

  /** Which rung of its store's extractor produced this row. A higher rung under the same {@link importKey} replaces the stored row. */
  extractorRevision?: number;

  /**
   * The version of the Ascenda collector that sent this event: the release tag
   * without its `v` (`0.1.28`), or `unreleased` for a build from a checkout.
   * Set by every payload builder in this repo, after the caller's metadata, so
   * no mapper can override it.
   *
   * A diagnostic field, in the sense `metricKeys.ts` gives the word: nothing
   * is required to read it. A collector that predates an event type sends a
   * zero for it, and without the version a reader can't tell that zero from
   * one a current collector measured.
   */
  collectorVersion?: string;

  /**
   * The operating system the collector runs on: `darwin`, `win32`, `linux`,
   * `wsl` (Linux inside Windows' subsystem, split out so a Windows machine is
   * counted as one), or `other`. Set beside `collectorVersion` by the same
   * builders, after the caller's metadata. Coarse on purpose: no OS version,
   * architecture or machine name.
   */
  collectorPlatform?: "darwin" | "win32" | "linux" | "wsl" | "other";
};

/**
 * The named fields of {@link AscendaEventMetadata}, as a runtime list.
 *
 * The type above is an intersection with `Record<string, …>`, so any key
 * compiles — which is the hole `metricKeys.ts` closed for `metrics{}` and
 * this list closes for live-collector `metadata{}`. A hook adapter's guard
 * test runs its mapper and checks every key it emits against this list plus
 * `METRIC_KEYS`; anything else would be accepted by ingestion and read by
 * nothing. Pinned against the type itself by
 * `tests/eventMetadataFields.test.mjs`, so the two cannot drift silently.
 */
export const EVENT_METADATA_FIELDS = [
  "language",
  "fileType",
  "durationBucket",
  "tokenPressureBucket",
  "linesChangedBucket",
  "commandClass",
  "gitAction",
  "milestoneKind",
  "reviewAction",
  "reviewOutcome",
  "branchHash",
  "accountKey",
  "repoKey",
  "headRepoKey",
  "prCreatedAt",
  "prClosedAt",
  "prMergedAt",
  "branchKey",
  "promptId",
  "autonomyMode",
  "modelClass",
  "modelId",
  "effortLevel",
  "effortClass",
  "modelRoute",
  "userModified",
  "outcome",
  "trigger",
  "promptClass",
  "promptSizeBucket",
  "reason",
  "afterHours",
  "activity",
  "message",
  "host",
  "toolName",
  "runtime",
  "sessionEndReason",
  "interruptionKind",
  "waitMs",
  "waitEndedBy",
  "waitConfidence",
  "backgroundKind",
  "runMs",
  "errorKind",
  "resumesAt",
  "backgroundTasks",
  "subagentId",
  "subagentClass",
  "simulated",
  "relatedEventType",
  "skillVersion",
  "taskFingerprint",
  "importKey",
  "extractionId",
  "importSchema",
  "extractorRevision",
  "collectorVersion",
  "collectorPlatform"
] as const;

/**
 * The event itself: what happened, when, where, and under which consent
 * scope. Nothing here depends on an Ascenda account, so a local sink or a
 * third-party consumer can take a body on its own.
 *
 * `consentScope`, `provenance` and `privacyMode` sit here, not in the
 * envelope, because they describe the event (a semantic signal is a
 * different kind of claim from a host event) and travel with it wherever
 * it goes.
 */
export type AscendaEventBody = {
  source: AscendaTelemetrySource;
  eventType: AscendaTelemetryEventType;
  occurredAt: string;
  /**
   * Minutes the emitter's local clock is AHEAD of UTC at `occurredAt`
   * (Brisbane = 600, Los Angeles = -420). Optional only so an older
   * collector's payload still validates; every collector in this repo sends
   * it.
   *
   * It exists because `occurredAt` is UTC and carries no offset, so a
   * consumer had no way to recover the person's own clock — and the backend
   * was reading UTC hours as if they were local. Far from UTC that flags the
   * working day as after-hours and misses the actual evenings — the two rules
   * barely agree.
   *
   * An offset rather than an IANA zone, deliberately. It answers every
   * question a consumer actually has — after-hours, which local day, which
   * local week — while naming only a rough longitude band, where
   * "Australia/Brisbane" narrows a person considerably. Sending less that
   * still answers the question is the cheaper privacy position.
   *
   * Per event, not per install: an offset is a property of an instant, so a
   * DST boundary inside a backfill is captured rather than flattened.
   */
  utcOffsetMinutes?: number | null;
  /**
   * For a type in {@link SEMANTIC_WORK_SIGNAL_EVENT_TYPES}, always send `"low"`.
   * Severity is a judgement against the person's own baseline, which the
   * emitter — hook or skill — cannot see; computing it here would mean an
   * agent asserting "this is elevated" from a single interaction, exactly the
   * inference §12e rules out. The only legitimate severity for these six comes
   * from the backend's own z-scored evaluation, never from the payload.
   */
  severity: AscendaSeverity;
  sessionId?: string | null;
  workspaceHash?: string | null;
  projectHash?: string | null;
  consentScope: ToolConsentScope;
  provenance: string;
  privacyMode: AscendaPrivacyMode;
  metadata?: AscendaEventMetadata;
};

/**
 * What Ascenda's ingest needs to deliver a body exactly once to the right
 * pairing. The write token rides in the `Authorization` header, so it's
 * never part of either half.
 */
export type AscendaDeliveryEnvelope = {
  /** The paired installation this event is attributed to. Issued by pairing. */
  toolInstallationId: string;
  /**
   * Client-minted replay guard, accepted on both `POST /v1/tool-events` and
   * `POST /v1/tool-events/batch`. Dedupe is enforced server-side; confirm the
   * deployed backend answers a replay `duplicate` before relying on it. A v4
   * UUID is enough — it needs no meaning, only stability.
   *
   * Top-level, deliberately not inside `metadata`: `importKey` lives there,
   * is a different column with different semantics, and the two do not
   * collide. An event may carry both.
   *
   * Minted where the payload is first constructed — at enqueue, never at
   * send. A key minted on send is a fresh key per retry, which is the same as
   * no key. An event delivered first time must carry the same key it would
   * have carried had it been queued, so the key's meaning does not depend on
   * which path the event took.
   *
   * At most {@link IDEMPOTENCY_KEY_MAX_LENGTH} characters after trimming;
   * longer is `validation_failed`, not truncated. Blank or whitespace-only is
   * treated as absent. Uniqueness is per (person, installation), so a backlog
   * drained across a re-pair lands again.
   *
   * A replay answers `status: "duplicate"` — on the single door as the whole
   * response, on the batch door per item alongside
   * `reason: "already_delivered"`. Branch on `status`, never on `reason`: a
   * duplicate is a success with nothing to do. Optional, permanently —
   * omitting it keeps the un-deduplicated behaviour and needs no minimum
   * client version.
   */
  idempotencyKey?: string;
};

/** The envelope's keys, in the order they appear on the wire. */
export const DELIVERY_ENVELOPE_KEYS = ["toolInstallationId", "idempotencyKey"] as const satisfies readonly (keyof AscendaDeliveryEnvelope)[];

/**
 * The JSON object `POST /v1/tool-events` takes: envelope and body flattened
 * into one object. The ingest contract is fixed, so this shape doesn't move;
 * the split above exists for code that only needs one half.
 */
export type AscendaEventPayload = AscendaDeliveryEnvelope & AscendaEventBody;

/**
 * Flattens an envelope and a body into the wire payload.
 *
 * Key order is part of the bytes a sender has always put on the wire, so it's
 * kept: `toolInstallationId` first, then the body in its own order, with
 * `idempotencyKey` straight after `occurredAt`. An absent key stays absent.
 */
export function joinEventPayload(envelope: AscendaDeliveryEnvelope, body: AscendaEventBody): AscendaEventPayload {
  const payload: Record<string, unknown> = { toolInstallationId: envelope.toolInstallationId };
  for (const [key, value] of Object.entries(body)) {
    payload[key] = value;
    if (key === "occurredAt" && envelope.idempotencyKey !== undefined) {
      payload.idempotencyKey = envelope.idempotencyKey;
    }
  }
  return payload as AscendaEventPayload;
}

/** The inverse of {@link joinEventPayload}: a wire payload split into its two halves. */
export function splitEventPayload(payload: AscendaEventPayload): { envelope: AscendaDeliveryEnvelope; body: AscendaEventBody } {
  const { toolInstallationId, idempotencyKey, ...body } = payload;
  const envelope: AscendaDeliveryEnvelope = { toolInstallationId };
  if (idempotencyKey !== undefined) envelope.idempotencyKey = idempotencyKey;
  return { envelope, body };
}

/** Longest `idempotencyKey` the ingest doors accept; a longer one is rejected, not truncated. */
export const IDEMPOTENCY_KEY_MAX_LENGTH = 128;

/**
 * The two `status` words that mean an event is on the server and needs no
 * further delivery. `duplicate` is the answer to a replayed
 * {@link AscendaDeliveryEnvelope.idempotencyKey} (or a replayed `importKey`); it
 * writes nothing server-side and must be treated exactly like `accepted` for
 * eviction — retrying it would make a backlog immortal, and counting it as a
 * rejection would report a healthy collector as failing.
 */
export type ToolEventDeliveredStatus = "accepted" | "duplicate";
export const TOOL_EVENT_DELIVERED_STATUSES: readonly ToolEventDeliveredStatus[] = ["accepted", "duplicate"];

export type WorkloadCategory = "creation" | "verification" | "supervision" | "risk" | "neutral" | "unclassified";

/** Canonical event -> workload category mapping, per the API reference catalog table. */
export const EVENT_WORKLOAD_CATEGORY: Record<AscendaTelemetryEventType, WorkloadCategory> = {
  create_focus_session: "creation",
  ai_prompt_submitted: "creation",
  ai_generation_completed: "creation",
  ai_file_write: "creation",
  ai_file_edit: "creation",
  editor_verification_activity: "verification",
  compile_diagnostic: "verification",
  editor_correction_activity: "supervision",
  ai_correction_prompt: "supervision",
  supervis_meeting_load: "supervision",
  ai_tool_call_started: "supervision",
  ai_tool_call_completed: "supervision",
  ai_tool_call_failed: "supervision",
  // Collaboration (the report's §4.2 collaboration family). Both review
  // events are supervision: being asked to check work, and checking it, are
  // the load the report's "verification overload" concern is about — the one
  // that concentrates on senior engineers as a team adopts AI. Opening a pull
  // request is creation: it is the point your own work leaves your hands.
  review_requested_of_me: "supervision",
  review_given: "supervision",
  pull_request_opened: "creation",
  // Where a pull request of yours ended up. A boundary like a turn ending, not
  // work in itself, so neutral: it must not weigh on any workload leg.
  pull_request_closed: "neutral",
  pull_request_merged: "neutral",
  context_pressure_high: "risk",
  agent_loop_long: "risk",
  after_hours_ai_session: "risk",
  compile_error: "risk",
  tool_failure: "risk",
  recovery_offline_period: "neutral",
  context_compression_manual: "neutral",
  context_compression_auto: "neutral",
  editor_activity: "neutral",
  // The agent finished a turn and handed back to the person. A boundary, not
  // work: it closes the agent's stretch and opens the person's, which the next
  // `ai_prompt_submitted` closes. Neutral so a marker sent once per turn
  // doesn't weigh on any workload leg.
  ai_turn_completed: "neutral",
  // The agent's turn stopped on an API error or a usage limit instead of
  // finishing. A boundary like `ai_turn_completed`, and neutral for the same
  // reason: it ends the agent's stretch without being work of its own.
  ai_turn_halted: "neutral",
  // A subagent began or finished under a session. Boundaries, not work: the
  // subagent's own tool calls and edits arrive as their own events and carry
  // their own categories. A reader pairs these on `subagentId` to count how
  // many agents ran at once; neutral so that count weighs on no workload leg.
  subagent_started: "neutral",
  subagent_stopped: "neutral",

  // The agent stopped and is waiting on the person: Claude Code's
  // `Notification`, Codex's `PermissionRequest`. Supervision, beside the other
  // oversight overhead, because that is what it is — time the person spends
  // attending to the agent rather than to the work.
  //
  // Deliberately NOT risk. Risk is the leg that reads as something going
  // wrong, and being asked is not a failure; classifying it there is the first
  // step toward an interruption count becoming a score, a streak, or something
  // that fires on a miss. It must never become any of those.
  supervision_interruption: "supervision",
  // How long that wait lasted, inferred from the next hook that could only
  // have fired after an answer. Same leg, same rule: overhead to be counted,
  // never a score.
  supervision_wait_ended: "supervision",
  // A background command finished. Neutral: the time is the machine's, and
  // counting it as supervision would charge a person for a CI queue.
  background_task_ended: "neutral",

  // The agent asked to run a tool, and the auto-mode classifier refused one.
  // Claude Code's `PermissionRequest` and `PermissionDenied` hooks. Neutral,
  // because the Notification for the same prompt is already counted above as
  // `supervision_interruption`, and counting both would weigh one prompt
  // twice. These rows exist for the public event stream: which tool asked, and
  // under which posture. `permission_requested` fires before the person
  // answers and no hook reports their answer, so neither event says whether
  // the request was granted.
  permission_requested: "neutral",
  permission_denied: "neutral",

  // Semantic (agent-observed) — see SEMANTIC_WORK_SIGNAL_EVENT_TYPES.
  approach_churn_detected: "risk",
  goal_drift_detected: "risk",
  progress_stalled: "risk",
  progress_recovered: "neutral",
  session_intention_declared: "neutral",
  scope_change_declared: "neutral"
};

/**
 * `transport_error` covers everything that stopped the event reaching a verdict
 * — DNS failure, connection reset, timeout, and every HTTP status the ingest
 * door does not spell out (429, 5xx, a proxy's 502). It exists because the
 * alternative was a thrown `AscendaApiError`, and on the hook path a throw is
 * indistinguishable from silence: it unwound to a top-level catch that wrote to
 * a stderr the host discards. A named outcome can be recorded, retried and
 * reported; an exception could only be swallowed.
 */
export type IngestResult = "accepted" | "auth_failed" | "consent_missing" | "validation_failed" | "transport_error" | "other";

export const ASCENDA_CONSENT_SCOPE: ToolConsentScope = "ide_telemetry";
export const ASCENDA_PROVENANCE = "ai_work_telemetry";

/** The consent scope every event in {@link SEMANTIC_WORK_SIGNAL_EVENT_TYPES} must carry. */
export const ASCENDA_SEMANTIC_CONSENT_SCOPE: ToolConsentScope = "semantic_work_signals";

/**
 * Collaboration events ride `workflow_telemetry`, not `ide_telemetry`: a pull
 * request is not an IDE event, and the two are separately revocable on purpose
 * — someone may be willing to share how they work in their editor and not how
 * they work with their team.
 */
export const ASCENDA_COLLABORATION_CONSENT_SCOPE: ToolConsentScope = "workflow_telemetry";

/**
 * The consent scope every retrospectively imported event must carry — see
 * `@ascenda-one/history-import`, which is the only thing that emits them.
 */
export const ASCENDA_HISTORICAL_CONSENT_SCOPE: ToolConsentScope = "historical_import";
export const ASCENDA_SEMANTIC_PROVENANCE = "semantic_work_signals";

// The metric-key vocabulary — the `metrics{}` counterpart to
// EVENT_WORKLOAD_CATEGORY above. See ./metricKeys.ts.
export {
  METRIC_KEYS,
  backendMetricKeys,
  localMetricKeys,
  type MetricKey,
  type MetricKeySpec,
  type MetricReader,
  type MetricValue
} from "./metricKeys";

// The changes an organisation has published to the person this tool is paired
// to. See ./initiatives.ts.
export type { InitiativeResult, InitiativeStatus, TeamInitiative } from "./initiatives";

// The purposes of the person's own organisation study that count them unless
// they object. See ./studyNotices.ts.
export type { StudyNotice } from "./studyNotices";
