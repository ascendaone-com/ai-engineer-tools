# Tool Pairing API Reference (Target Contract)

This is the corrected target-state contract for tool teams to implement against in parallel with backend changes.

It reflects planned behavior for:

- stable pairing status polling
- explicit token renewal
- consent-aware ingest
- canonical telemetry event vocabulary
- route/version alignment

## Route and Versioning

Canonical public base route: `/v1`

No compatibility aliases are provided.

## Lifecycle Summary

1. Tool creates pairing session (anonymous).
2. Authenticated user confirms pairing.
3. Tool polls pairing status until paired.
4. Tool ingests events with event token.
5. Tool renews event token via explicit renew endpoint before/at expiry.
6. On revoke, tool stops ingest and re-pairs.

## Model Shape Spec (Complete Contract)

### Enums and type aliases

```ts
export type PairingSessionStatus = "pending" | "paired" | "expired" | "cancelled";
export type ToolEventSeverity = "low" | "medium" | "high" | "critical";
export type ToolEventPrivacyMode = "metadata_only" | "content_opt_in";

export type ToolConsentScope =
  | "ide_telemetry"
  | "workflow_telemetry"
  | "subjective_checkins"
  | "semantic_work_signals"  // content-derived classification, own opt-in, default off
  | "historical_import";     // retrospective backfill of the past, own opt-in, default off

export type WorkloadCategory =
  | "creation"
  | "verification"
  | "supervision"
  | "risk"
  | "neutral"
  | "unclassified";
```

### Pairing DTOs

```ts
export interface CreateToolPairingSessionRequest {
  toolInstallationId: string;     // required, <= 128
  toolType: string;               // required (see ToolType conventions)
  displayName?: string | null;    // optional
}

export interface CreateToolPairingSessionResponse {
  pairingSessionId: string;       // GUID
  code: string;                   // 6 digits
  deviceCode: string;             // alias of code
  secret: string;                 // opaque secret
  qrUrl: string;                  // https confirm page, or legacy ascenda:// deep link
  expiresAt: string;              // ISO8601 UTC, now + 10 min
}

export interface ConfirmToolPairingBySecretRequest {
  secret: string;                 // required
  deviceId: string;               // required
}

export interface ConfirmToolPairingByCodeRequest {
  code: string;                   // required
  deviceId: string;               // required
}

export interface ConfirmToolPairingByDeviceCodeRequest {
  deviceCode: string;             // required
  deviceId: string;               // required
}

export interface ToolPairingStatusResponse {
  status: PairingSessionStatus;
  toolInstallationId: string | null;
  eventWriteToken: string | null; // non-null only on first paired transition
  pairedAt: string | null;        // ISO8601 UTC
}

export interface ConnectedToolDto {
  toolInstallationId: string;
  toolType: string;
  displayName: string | null;
  pairedAt: string | null;
  lastSeenAt: string | null;
}

export interface ConnectedToolsResponse {
  tools: ConnectedToolDto[];
}

export interface RenewToolTokenRequest {
  toolInstallationId: string;     // required
}

export interface RenewToolTokenResponse {
  eventWriteToken: string;
  expiresAt: string;              // ISO8601 UTC
}
```

### Tool telemetry DTOs

```ts
export interface ToolEventRequest {
  toolInstallationId: string;          // required
  source: string;                      // required canonical source (see Source registry)
  eventType: string;                   // required, must be a canonical catalog value
  occurredAt?: string;                 // optional ISO8601 UTC, defaults to now
  severity?: ToolEventSeverity;        // defaults to low
  sessionId?: string | null;
  workspaceHash?: string | null;
  projectHash?: string | null;

  consentScope?: ToolConsentScope | null;
  provenance?: string | null;          // e.g. ai_work_telemetry, app_context
  privacyMode?: ToolEventPrivacyMode;  // top-level preferred

  metadata?: Record<string, unknown> | null;

  // Optional, permanently. Client-minted replay guard (v4 UUID; ≤128 chars,
  // trimmed, blank = absent). Top-level — not the same thing as
  // metadata.importKey. Unique per (person, installation). A replay answers
  // status "duplicate" and writes nothing. Mint at enqueue, never at send.
  idempotencyKey?: string;
}

export interface ToolEventBatchRequest {
  events: ToolEventRequest[];          // max configured server-side
}

export interface ToolEventAcceptedResponse {
  status: "accepted" | "duplicate";  // duplicate: idempotencyKey or importKey already seen, nothing written
}

export interface ToolEventBatchResponse {
  accepted: number;
  duplicate: number;                 // already imported; neither stored nor failed
  rejected: number;
  results: Array<{
    index: number;
    status: "accepted" | "duplicate" | "rejected";
    reason?: string;                 // duplicates: "already_delivered" (idempotencyKey) or "already_imported" (importKey). Branch on status, never on reason.
  }>;
}

export interface ErrorResponse {
  error: string;
  code?: string;
  detail?: string;
}
```

## Telemetry Event Catalog

Backend owns this catalog. Producers MUST emit these canonical `eventType` values exactly.
There are no aliases: alternate spellings are treated as `unclassified`, not remapped.
The same registry is used across ingest, aggregate writing, and telemetry reporting.

### Workload category mapping (canonical vocabulary)

| Canonical eventType | Category |
|---|---|
| create_focus_session | creation |
| ai_prompt_submitted | creation |
| ai_generation_completed | creation |
| ai_file_write | creation |
| ai_file_edit | creation |
| editor_verification_activity | verification |
| compile_diagnostic | verification |
| editor_correction_activity | supervision |
| ai_correction_prompt | supervision |
| supervis_meeting_load | supervision |
| ai_tool_call_started | supervision |
| ai_tool_call_completed | supervision |
| ai_tool_call_failed | supervision |
| context_pressure_high | risk |
| agent_loop_long | risk |
| after_hours_ai_session | risk |
| compile_error | risk |
| tool_failure | risk |
| recovery_offline_period | neutral |
| context_compression_manual | neutral |
| context_compression_auto | neutral |
| editor_activity | neutral |
| ai_turn_completed | neutral |
| ai_turn_halted | neutral |
| subagent_started | neutral |
| subagent_stopped | neutral |
| background_task_ended | neutral |
| approach_churn_detected | risk |
| goal_drift_detected | risk |
| progress_stalled | risk |
| progress_recovered | neutral |
| session_intention_declared | neutral |
| scope_change_declared | neutral |

The last six are **semantic**: agent-observed interaction patterns (repeated
approach churn, drift from a declared goal, a stalled or recovered session, an
intention or scope change the user or agent declared) rather than a single
deterministic host event. They require `consentScope: "semantic_work_signals"`
and `metadata.skillVersion` — see Privacy and Metadata Rules. **As of this
revision the client-side contract package defines these types; backend
ingestion classification has not yet been extended to recognise them, so
until that lands they accept but classify as `unclassified`, per the rule
below.** That is the expected, tracked state
of an in-progress rollout, not drift to fix.

Unknown `eventType` handling:

- Accepted (not rejected) but tagged as `unclassified`.
- Counted in the `unclassifiedPercent` operational metric so drift is visible.
- Tools should treat a rising unclassified percentage as a contract mismatch to fix.

## Source Registry

Canonical `source` values (emit exactly; no aliases):

- `vscode_extension`
- `cursor_mcp`
- `claude_code`
- `copilot_otel`
- `cli_agent`
- `mcp_server`
- `activity_signals`

Canonical `toolType` values (emit exactly; no aliases):

- `vscode_extension`
- `cursor_mcp`
- `claude_code`
- `copilot_otel`
- `cli_agent`
- `mcp_server`
- `other`

Validation:

- Unknown `toolType` is rejected at pairing with `400`.
- Unknown `source` is accepted but its events classify as `unclassified` (visible in metrics).

## Endpoints

All endpoints are shown as canonical `/v1`.

### 1) Create pairing session

- Method: `POST`
- Path: `/v1/tool-pairing-sessions`
- Auth: none

Optional body fields `orgJoinCode` and `mode: "report"` make the pairing
carry an organisation study join, so one confirmation pairs the tool and joins
the study. When the server takes them, the 200 response adds:

```json
{
  "studyJoin": {
    "organisationName": "Northview Health",
    "mode": "report",
    "windowStartUtc": "2026-10-13T00:00:00.000Z",
    "windowEndUtc": "2026-11-10T00:00:00.000Z",
    "optionalImportStores": ["git"]
  }
}
```

`optionalImportStores` is there only when the join includes the history
import. See "Optional import stores" below.

A response without `studyJoin` means the pairing carries no join; a client
that wants the study joins it separately. A bad code is refused with the codes
`org-study-join-sessions` uses: `join_code_not_found`, `no_live_study`,
`unknown_mode`.

A session that carries a join is confirmed from its link only. Confirming it
with a typed code returns `409 study_join_needs_review`. Declining refuses
both the pairing and the join.

### 2) Confirm pairing (authenticated user)

- `POST /v1/tool-pairing-sessions/{pairingSessionId}/confirm` (secret)
- `POST /v1/tool-pairing-sessions/confirm-by-code`
- `POST /v1/tool-pairing-sessions/confirm-device-code`

Auth: user bearer auth

### 3) Poll pairing status

- Method: `GET`
- Path: `/v1/tool-pairing-sessions/{pairingSessionId}/status`
- Auth: none

Status semantics:

- For a session that carries a join, the response adds `studyJoin`
  (`joinSessionId`, `status`, `organisationName`, `studyKind`, `mode`,
  `windowStartUtc`, `windowEndUtc`, `granted[]`, `refusedReason`,
  `importStores`) next to
  `eventWriteToken`. Its `status` can still be `pending` for a moment after
  the pairing reads `paired`; clients keep polling until it settles.
- Polling status does not rotate token repeatedly.
- On first transition to `paired`, response includes `eventWriteToken`.
- After that, status may return `eventWriteToken: null` while still paired.

Pending response shape is always full:

```json
{
  "status": "pending",
  "toolInstallationId": null,
  "eventWriteToken": null,
  "pairedAt": null
}
```

### 4) Renew event token

- Method: `POST`
- Path: `/v1/connected-tools/{toolInstallationId}/renew-token`
- Auth: user bearer auth

Response:

```json
{
  "eventWriteToken": "eyJ...",
  "expiresAt": "2026-08-02T10:41:44.013Z"
}
```

Rules:

- Token TTL is 30 days.
- Renewal rotates token and revokes previous active token.
- Clients should renew when near expiry or on 401 token failures.

### 4a) Tool-scoped renew event token (unattended tools)

- Method: `POST`
- Path: `/v1/tool-events/renew-token`
- Auth: `Authorization: Bearer <eventWriteToken>`

Response:

```json
{
  "eventWriteToken": "eyJ...",
  "expiresAt": "2026-08-02T10:41:44.013Z"
}
```

### 5) Ingest tool event

- Method: `POST`
- Path: `/v1/tool-events`
- Auth: `Authorization: Bearer <eventWriteToken>`

### 6) Batch ingest tool events

- Method: `POST`
- Path: `/v1/tool-events/batch`
- Auth: `Authorization: Bearer <eventWriteToken>`

### 7) Connected tools

- `GET /v1/connected-tools`
- `DELETE /v1/connected-tools/{toolInstallationId}`

### 8) Operational metrics (admin)

- Method: `GET`
- Path: `/v1/tool-telemetry/metrics`
- Auth: user bearer auth, Admin role required
- Query: `window_start`, `window_end` (ISO8601 UTC; defaults to last 24h)

Returns ingest accepted/rejected-by-reason counts, pairing success/expiry/revoke counts,
aggregate writer row count + lag, unclassified-event percent, and baseline coverage.

## Consent Lease Enforcement

Ingest requires active consent for the resolved scope.

Primary resolution:

1. `consentScope` field (if provided)
2. source-based mapping fallback

Scope mapping:

- `ide_telemetry` -> `AiDataProcessing`
- `workflow_telemetry` -> `DataSharing`
- `subjective_checkins` -> `WeeklyCheckins`
- `semantic_work_signals` -> `SemanticWorkSignals`
- `historical_import` -> `HistoricalImport` — **live.** Enforced by the
  deployed backend since 20 Aug 2026, and verified against a real backfill on
  25 Aug 2026.

**Provenance overrides the claimed scope for retrospective events.** An event
whose `provenance` is `historical_direct`, `historical_derived` or
`historical_unparsed` requires an active `HistoricalImport` lease whatever
`consentScope` it sends — an unrecognised scope otherwise falls back to
`AiDataProcessing`, which would let a backfill ride in on live-telemetry
consent. Neither lease implies the other, and pairing grants neither.

Source fallback mapping examples:

- `vscode_extension`, `cursor_mcp`, `claude_code`, `copilot_otel`, `cli_agent`, `mcp_server` -> `AiDataProcessing`
- `calendar`, `meeting`, `email`, `slack`, `teams`, `activity_signals` -> `DataSharing`

Persisted audit fields on ingested events:

- `consentScope` (resolved)
- `provenance`
- `ingestionSource`

## Privacy and Metadata Rules

Privacy mode resolution order:

1. `request.privacyMode`
2. `request.metadata.privacyMode`
3. `metadata_only`

Sanitized metadata strips sensitive keys:

- `prompt`, `response`, `sourceCode`, `code`, `fileName`, `filePath`, `branch`, `repository`, `terminalOutput`

Collector version:

- Every event a collector in this repo sends carries `metadata.collectorVersion`:
  the release it was built from, without the `v` (`0.1.28`), or `unreleased` for
  a build from a checkout. It's diagnostic, and nothing is required to read it.
  A collector older than an event type sends nothing for that type. The version
  is how a reader tells that absence from a zero a current collector measured.
- Beside it, `metadata.collectorPlatform`: the operating system the collector
  runs on, one of `darwin`, `win32`, `linux`, `wsl` or `other`. `wsl` is Linux
  running inside Windows, kept apart from `linux` so a Windows machine counts as
  one. Nothing finer is sent: no OS version, architecture or machine name.
  Older collectors send nothing, which reads as unknown, not as any platform.

Prompt size:

- `ai_prompt_submitted` from the hook collectors (Claude Code, Codex, Cursor,
  Gemini CLI, Windsurf and Copilot CLI) carries `metadata.promptSizeBucket`:
  `s` (up to 280 characters), `m` (up to 2,000), `l` (up to 8,000) or `xl`.
  The collector works it out and drops the text. Neither the prompt nor its
  length is sent. The key is optional: older collectors, and payloads with no
  prompt, send none, which reads as unknown, not as small.

Semantic event rules (the six `*_detected`/`*_declared`/`progress_*` types):

- `consentScope` must be `"semantic_work_signals"` — a lease on `ide_telemetry` alone does not cover these.
- `metadata.skillVersion` is required. Planned backend behavior: reject with `validation_failed` if absent (tracked with B4; not yet implemented server-side as of this revision).
- `severity` must be `"low"`. The emitter has no baseline to judge against; any elevated reading comes from the backend's own evaluation, never the payload.
- `metadata.taskFingerprint`, when present, must be a hash — never raw task text.

Retrospective import rules (events with a `historical_*` provenance):

> **Status: live.** The deployed backend has enforced these rules since
> 20 Aug 2026. The one most likely to surprise a client author: with no
> `HistoricalImport` lease on the account, every event of a backfill is
> rejected `consent_missing_or_expired`, and **pairing does not grant that
> lease** — it auto-grants `AiDataProcessing` only. Grant it through the
> consent API before shipping backdated events; a whole batch coming back
> rejected on that reason is the gate working, not a broken token.


- `provenance` must be `historical_direct`, `historical_derived` or
  `historical_unparsed` — exact match, not a prefix rule. Anything else is
  ordinary telemetry, gated the ordinary way.
- `consentScope` must be `"historical_import"`, and an active `HistoricalImport`
  lease is required regardless of what the field says (see Consent Lease
  Enforcement). Pairing does not grant it.
- `metadata.importKey` is **required**: the stable reference to the source record
  the event was reconstructed from, identical on every re-run over the same
  records. Absent or blank → `validation_failed`; longer than 128 chars →
  `validation_failed` (truncating would break dedup in both directions).
- Ingest dedups on `(pairedUser, toolInstallation, importKey)`. A replay answers
  `duplicate` and writes nothing. It dedups on that key **alone** — not on
  `(extractionId, importKey)`, since an extraction id is fresh per run and would
  make every key unique. A re-run with a new `extractionId` over the same source
  records therefore still dedups.
- `metadata.extractionId` is provenance, not identity. The first run's value stays
  on the stored event; a replay does not restamp it.
- Backdated events never fire moment triggers.
- Non-historical events may also send `importKey` to get idempotent retries; dedup
  keys off the key, the consent gate off the provenance, independently.

## Revocation Behavior

Revocation endpoint:

- `DELETE /v1/connected-tools/{toolInstallationId}`

Effects:

- installation marked revoked
- active event tokens revoked
- subsequent event ingest rejected with `401`

Client behavior:

- clear local token
- stop telemetry sends
- require new pairing flow

Important pairing rule:

- Anonymous create-session does not clear revoked state.
- Revoked state is cleared only after authenticated user confirmation.

## Error Semantics

### Pairing

- `400` invalid/expired code or secret
- `401` unresolved/invalid authenticated user
- `423` confirmation lockout active after repeated failures (`pairing_locked_out`)
- `429` too many confirmation attempts in short window (`pairing_rate_limited`)

### Tool ingest

- `400` malformed payload
- `401` missing/invalid/revoked token
- `403` `consent_missing_or_expired`
- `422` validation failure (when strict schema mode enabled)

Example:

```json
{ "error": "consent_missing_or_expired" }
```

## ToolInstallationId and ToolType Conventions

`toolInstallationId`:

- stable per installation
- max 128 chars
- recommended format: `<toolType>:<uuid>`
- examples:
  - `vscode_extension:3b53f1dc-13ee-45b4-9f5f-845f4abf829f`
  - `cursor_mcp:6a2eab0e-0df6-4c90-bf2b-f8a47eaa7a0e`

`toolType` allowed values:

- `vscode_extension`
- `cursor_mcp`
- `claude_code`
- `copilot_otel`
- `cli_agent`
- `mcp_server`
- `other`

## Recommended Client Flow

```mermaid
sequenceDiagram
    participant T as Tool Client
    participant A as Ascenda API
    participant U as User App (Authenticated)

    T->>A: POST /v1/tool-pairing-sessions
    A-->>T: pairingSessionId, code/deviceCode, secret

    U->>A: POST /v1/tool-pairing-sessions/confirm-device-code
    A-->>U: status=paired

    loop Poll every 2-5s until paired
      T->>A: GET /v1/tool-pairing-sessions/{id}/status
      A-->>T: pending OR paired (+ initial eventWriteToken)
    end

    T->>A: POST /v1/tool-events (Bearer eventWriteToken)
    A-->>T: accepted OR 401/403

    alt token near expiry or 401 token failure
      T->>A: POST /v1/tool-events/renew-token (Bearer eventWriteToken)
      A-->>T: fresh eventWriteToken + expiresAt
      Note over T: Persist token, re-pair only if renew returns 401
    end

    alt user revokes tool
      U->>A: DELETE /v1/connected-tools/{toolInstallationId}
      A-->>T: subsequent ingest = 401
      Note over T: Renew fails, clear token and require full re-pair
    end
```

User-JWT renew (`POST /v1/connected-tools/{toolInstallationId}/renew-token`) is for the authenticated app only. Unattended tools must use tool-scoped renew (`POST /v1/tool-events/renew-token`).

## Integration Checklist

1. Use `/v1` routes only.
2. Persist `toolInstallationId`, `toolType`, and `pairingSessionId`.
3. Use `confirm-device-code` for modern clients.
4. Treat status polling as state check, not continuous token refresh.
5. Renew token via tool-scoped `POST /v1/tool-events/renew-token` (Bearer eventWriteToken).
6. Send explicit `consentScope` and `provenance`.
7. Use canonical event catalog values exactly (no aliases; unknown types classify as `unclassified`).
8. Send top-level `privacyMode`; avoid raw code/prompt payloads.
9. Handle `403 consent_missing_or_expired` by prompting consent renewal.
10. Handle `401` by tool-scoped renew first, then full re-pair if renew fails.

## Pairing Abuse Controls

Confirmation endpoints protected by abuse controls:

- `POST /v1/tool-pairing-sessions/{pairingSessionId}/confirm`
- `POST /v1/tool-pairing-sessions/confirm-by-code`
- `POST /v1/tool-pairing-sessions/confirm-device-code`

Policy:

- Rate limit: max 12 confirmation attempts per user per minute.
- Lockout: 5 failed confirmation attempts in a 15-minute window triggers lockout.
- Lockout and rate-limit responses include `retryAfterSeconds`.

Responses:

```json
{ "error": "pairing_rate_limited", "retryAfterSeconds": 60 }
```

```json
{ "error": "pairing_locked_out", "retryAfterSeconds": 900 }
```

## AIWorkloadAggregates Writer Pipeline

`AIWorkloadAggregates` is written by a server-side background pipeline, not directly by tool clients.

Pipeline components:

- `IAIWorkloadAggregateWriter` computes weekly user aggregates from `ToolTelemetryEvents`.
- `AIWorkloadAggregateBackgroundService` runs the writer every 15 minutes.
- `TelemetrySourceService` uses the same shared event catalog for reporting telemetry breakdowns.

Reporting source of truth:

- Telemetry breakdowns in reporting are aggregate-first and read from `AIWorkloadAggregates`.
- Legacy raw-event substring collation is retired.

Server-side rollup and baseline fusion:

- Backend derives workload rollups from raw events (`taskSwitchCount`, `interruptionCount`, `aiPromptCount`, `deepWorkMinutes`, `compileErrorCount`).
- Backend computes personal telemetry baseline deltas using a rolling 28-day lookback.
- Baseline deltas and rollups are fused with subjective metrics during normalization; tools only send discrete events and optional metadata.

Persisted baselines:

- `TelemetryUserBaseline` stores per-user rolling norms (AI prompt/day, task switch/day, after-hours %, deep-work minutes/day, compile-error/day).
- `TelemetryBaselineBackgroundService` recomputes baselines every 6 hours over a 28-day window.
- Reporting prefers persisted baselines and falls back to ad-hoc computation when none exist.

First-class audit columns:

- `ToolTelemetryEvents` persists `ConsentScope`, `Provenance`, `IngestionSource`, `RawEventType`, `CanonicalEventType`, and `WorkloadCategory` as dedicated columns (not only metadata) for query, compliance auditing, and retention.

Aggregation window and keying:

- Rolling lookback: 12 weeks (84 days).
- Grouping key: `AnonymousUserId + PeriodStart + PeriodEnd` (weekly buckets, UTC week start Monday).

Current derived fields:

- category scores and percentages (`creation`, `verification`, `supervision`)
- stress/risk counters (`ContextCompressionCount`, `ContextPressureHighCount`, `AgentLoopLongCount`, `ToolFailureCount`)
- `AfterHoursSessionCount` (distinct sessions outside 08:00-18:00 UTC)

Policy alignment:

- After-hours logic is standardized at UTC `<08:00` or `>=18:00` for aggregate writing and telemetry reporting.

## Organisation Study Join

`join` on a CLI agent — an organisation's study, joined in Report mode. The
shapes below are the settled contract, reconciled against the backend change
that ships it; this repository's own client does not gate on that change's
merge state, and neither does this document — treat it as current.

Report mode carries exactly two grants: AI assistant data processing
consent, and a one-time import of the AI-work history already on the
machine. There is no third, agent-observed grant in any command-line mode.

### Model shape

```ts
export type StudyJoinMode = "report";

/** A stable numeric code plus the backend's own internal name — neither is display text. */
export type StudyJoinGrant = { code: number; name: string };

export type StudyJoinStartResponse = {
  joinSessionId: string;
  deviceCode: string;
  expiresAt: string;
  organisationName: string;
  /** An internal kind name (e.g. `Report30`), not display text — `join` translates it. */
  studyKind: string;
  windowStartUtc: string;
  windowEndUtc: string;
  grants: StudyJoinGrant[];
  /** Offered as an unticked box on the confirm page. Only when the join includes the history import. */
  optionalImportStores?: string[];
};

export type StudyJoinSessionStatus = "pending" | "confirmed" | "expired" | "refused";

/**
 * `grant_failed` is a `refused` that can still carry a non-empty `granted`
 * list: confirming can fail partway through, after some grants already
 * landed. Those are real and active even though the join as a whole did
 * not complete, so a client renders them the same way a success's list
 * would, alongside the failure itself.
 *
 * `declined` is the person answering no on the confirming surface.
 * `not_enrolled` is the join not being able to enrol them in the study —
 * distinct from `withdrawn` (an existing participant who left).
 */
export type StudyJoinRefusedReason = "study_no_longer_live" | "withdrawn" | "grant_failed" | "declined" | "not_enrolled";

export type StudyJoinStatusResponse = {
  status: StudyJoinSessionStatus;
  /**
   * The list actually granted, read back from what is truly active — never
   * a mirror of what `grants` on the start response showed. On `confirmed`
   * this can be a genuine subset of that list (one grant attempt can fail
   * without failing the whole join). Also non-null on a `refused` whose
   * `refusedReason` is `grant_failed`, carrying whatever landed before the
   * failure. Null on `pending`, `expired`, and any other `refused`.
   */
  granted: StudyJoinGrant[] | null;
  /** Present only on `refused`; `expired` carries no reason of its own. */
  refusedReason: StudyJoinRefusedReason | null;
  /** The stores the person's active history-import grant covers. Has `git` if and only if git is granted. */
  importStores?: string[] | null;
};
```

Known grant codes: `501` (`AiDataProcessing`) and `507` (`HistoricalImport`).
Known study kinds: `Report30` and `Study90`. A grant or study kind this list
has not caught up to still arrives on the wire and still has to render — see
the fallback (humanise the internal name rather than hide it) in
`packages/tool-kit/src/studyJoin.ts`.

### Lifecycle

1. Tool starts a join: its own write token, the join code, and `mode: "report"`.
   `mode: "study"` is refused — that mode needs a signed-in app session.
2. The response is a preview plus a pending session — the organisation, the
   study, its window, and every grant Report mode carries, so the CLI can ask
   its one question before anything is confirmed. Nothing is granted yet.
3. A person confirms the returned device code, signed in as themselves:
   in the Ascenda app, or on the web page at `{apiBaseUrl}/join/{deviceCode}`
   (`/join` alone asks for the code). The tool's own write token cannot
   confirm this.
4. Tool polls status until `confirmed`, `expired` or `refused`. A refusal
   carries one of the enum reasons above; a client renders its own plain
   sentence for each rather than showing the wire value, and — for
   `grant_failed` specifically — whatever partial `granted` list came with
   it. `expired` carries no reason of its own.

### Error shape: which field is the stable code

The start door's structured errors (400/404/429) carry the identifier in a
separate `code` field, alongside a human-readable `error` string that is
prose, not a value to match on. Every other failure — a 401 here, the status
door's 404, and the confirm door's 400 — puts the identifier directly in
`error`, with no `code` at all. A client reads `code` first, falling back to
`error` only when `code` is absent.

### Endpoints

**Start** — `POST /v1/org-study-join-sessions`
Auth: Bearer eventWriteToken (the tool's own token, not a signed-in user's).
Body: `{ "joinCode": string, "mode": "report" }`.
200: `StudyJoinStartResponse`. 401 `{ "error": "…" }` for a missing or
revoked token. 400 `{ "error": "…", "code": "unknown_mode" }` for any mode
but `report`. 404 `{ "error": "…", "code": "join_code_not_found" }`. 404
`{ "error": "…", "code": "no_live_study" }` when nothing is open under that
code, including when the organisation's live study is scoped to a
department a CLI join cannot carry. 429
`{ "error": "…", "code": "too_many_open_sessions" }` when this tool already
has too many unconfirmed sessions open.

**Confirm** — `POST /v1/org-study-join-sessions/confirm-device-code`
Called from a signed-in app session, never from the CLI. Auth: Bearer user
session token. Body: `{ "deviceCode": string }`. 200: `StudyJoinStatusResponse`
— `confirmed` on success, but also `refused` directly (`study_no_longer_live`,
`withdrawn`, `not_enrolled`, or `grant_failed` with `granted` carrying
whatever landed) when confirming itself surfaces one of those outcomes
rather than a client having to poll status to learn it. One failure shape
for every other case — 400
`{ "error": "invalid_or_expired" }` — whether the code does not exist, has
expired, was already used, or belongs to a tool installation this person
did not pair. A distinct "wrong tool" response would let a caller tell
"this code exists but is not mine" apart from "this code does not exist",
which is a live-session oracle, so both answer the same way. 400 also
covers a missing `deviceCode` in the body.

**Poll status** — `GET /v1/org-study-join-sessions/{joinSessionId}/status`
No auth required — the session id itself is the only thing this answers to,
the same as pairing's own status poll, and it says nothing about who the
session is for until confirmed. 200: `StudyJoinStatusResponse`. 404
`{ "error": "unknown_session" }` for an unknown session.

### Optional import stores

Git history is an optional part of the history-import grant.

- **Offer.** `optionalImportStores: ["git"]` comes back on Start, on the
  pairing create response's `studyJoin`, and on the join preview, only when
  the history import is part of the join. The confirm page shows it as an
  unticked checkbox.
- **Choice.** The page sends `includeGit: boolean` (default false) with its
  confirm. A CLI never sends it.
- **Result.** `importStores` on the join's status, and on `studyJoin` in the
  pairing status, lists the stores the person's active grant covers. It has
  `git` if and only if git is granted. It follows the account's grant, not the
  session's checkbox, so a person who granted git elsewhere sees it on this
  session too, and a later re-grant without git removes it.
- **Ingest.** Store `git` is wire source `code_forge`. A historical
  `code_forge` event without git on the grant is rejected per item with
  `consent_source_not_granted`. Events already accepted stay until the whole
  history-import consent is revoked.

### What the CLI never does

The CLI never sends a confirmation on a person's behalf, and never offers a
flag that answers its own question. The device code exists so consent is
given somewhere a script cannot reach — currently only a signed-in app
session, since no web page can confirm a join session yet.
