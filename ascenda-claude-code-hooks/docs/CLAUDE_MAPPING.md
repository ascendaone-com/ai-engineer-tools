# Claude Code to Ascenda Mapping

Aligned to [TOOL_PAIRING_API_REFERENCE.md](../../api-docs/TOOL_PAIRING_API_REFERENCE.md) canonical event catalog.

This adapter is the **primary Phase 1 source for `AIInteractionLoad`** and workflow friction signals in the tooling repo.

## Event mapping (catalog only)

| Claude hook | Ascenda event | Workload category |
| --- | --- | --- |
| SessionStart (startup/resume) | `create_focus_session` | creation |
| SessionStart (clear/compact) | *(skipped — a context reset, not a new session)* | — |
| UserPromptSubmit | `ai_prompt_submitted` | creation |
| UserPromptSubmit (correction inferred) | `ai_correction_prompt` | supervision |
| PreToolUse | `ai_tool_call_started` | supervision |
| PostToolUse Write | `ai_file_write` | creation |
| PostToolUse Edit/MultiEdit | `ai_file_edit` | creation |
| PostToolUse Bash test/lint/build | `editor_verification_activity` (`outcome: success`) | verification |
| **PostToolUseFailure** Bash test/lint/build | `compile_error` | risk |
| **PostToolUseFailure** (other tools) | `ai_tool_call_failed` | supervision |
| PostToolUse/Failure interrupted | `ai_tool_call_failed` (`outcome: cancelled`, `reason: manual_interrupt`) | supervision |
| PreCompact manual | `context_compression_manual` | neutral |
| PreCompact auto | `context_compression_auto` | neutral |
| PostCompact | `context_pressure_high` | risk |
| Stop (every turn) | `ai_turn_completed` (`backgroundTasks` when listed) | neutral |
| Stop (long duration only) | `agent_loop_long` | risk |
| StopFailure | `ai_turn_halted` (`errorKind`, `resumesAt` for a usage limit) | neutral |
| Notification | *(skipped — no catalog event)* | — |
| SessionEnd (every reason) | `recovery_offline_period` (`activity: session_ended`, `sessionEndReason`) | neutral |
| SubagentStart | `subagent_started` (`subagentId`, `subagentClass`) | neutral |
| SubagentStop | `subagent_stopped` (`subagentId`, `subagentClass`) | neutral |
| PostToolUse, command left in the background | `ai_tool_call_completed` (`outcome: unknown`, no duration) | supervision |
| UserPromptSubmit, background test/lint/build finished | `editor_verification_activity` or `compile_error` | as in the foreground |
| UserPromptSubmit, any background command finished | `background_task_ended` (`backgroundKind`, `outcome`, `runMs`, `waitMs`) | neutral |
| PermissionRequest | `permission_requested` (`toolName`, `autonomyMode`) | neutral |
| PermissionDenied (auto mode only) | `permission_denied` (`toolName`, `autonomyMode`) | neutral |

`SessionEnd` runs while Claude Code exits, so it doesn't send. It writes the
event to the outbox and returns, and the next hook of the same install delivers
it on its outbox pass: another open session's next tool call, or the next
`SessionStart`. The event keeps the `occurredAt` and `idempotencyKey` it
was built with.

## Subagents

`SubagentStart` and `SubagentStop` send a start and a stop for each subagent.
The row's `sessionId` is the parent session, `subagentId` is Claude Code's
`agent_id`, and `subagentClass` is what kind of agent it was. Count the open
spans under each session and you have how many agents ran at once.

Claude Code's `agent_type` is never sent. A custom agent's name comes from a
file someone wrote, so it's reduced to a class:

| `agent_type` | `subagentClass` |
|---|---|
| `general-purpose`, `Explore`, `Plan`, `statusline-setup`, `claude-code-guide` | `general_purpose`, `explore`, `plan`, `statusline_setup`, `claude_code_guide` |
| contains `:` (a plugin's agent, `my-plugin:reviewer`) | `plugin` |
| any other non-empty string | `custom` |
| `""` | `none` |
| not a string | `unknown` |
| not in the payload | key omitted |

A built-in agent newer than this table reads as `custom` until it's added.

Three things a reader has to handle:

- **Resumes.** A resumed subagent fires `SubagentStart` again under the same
  `agent_id`. A start for an id that's already open continues that span.
- **Internal agents.** Claude Code also fires `SubagentStop` for its own
  agents (prompt suggestions, `/btw`), with no start before it. A stop with no
  start isn't a span.
- **Teammates.** An in-process agent-team teammate fires `SubagentStart` for
  each message it handles. Whether it fires `SubagentStop` isn't documented,
  so close an open span at the session's end.

Any other event whose hook fired inside a subagent (its tool calls, mostly)
also carries `subagentId`, because Claude Code adds `agent_id` to those
payloads. `last_assistant_message` and `agent_transcript_path` on the stop
payload are never read.

## The live bus on a stop

The desktop app's gauges and settle bell read a local socket, separate from
the events above. Three hook moments end a turn there:

- `Stop` sends `stop` with `backgroundTasks`, the number of entries in the
  payload's `background_tasks` that haven't ended. Non-zero means the session
  is still working: the app keeps it open and won't call it settled. It
  trusts the count for an hour at most, because nothing fires when the last
  background task exits.
- `StopFailure` fires in place of `Stop` when the turn ends on an API error. It
  sends `halted` with `errorKind`: `rate_limit` for a usage limit, `error`
  for everything else. The app shows the session as stopped, not done.
  A usage limit can also carry `resumesAt` (P-D64.2): when the limit lifts,
  in epoch seconds on the minute. It's sent only when
  `autoContinueAtUsageLimit` is on (managed, then project-local, then
  project, then user settings, first one that sets it wins) and the reset
  is no more than six hours away. The time is read from the reset clause of
  `error_details` or `last_assistant_message` ("resets 4:30pm
  (Asia/Nicosia)"), in memory. Only the number goes on the bus. A sentence
  the parser can't read sends nothing. With `setup --capture-quota` the
  reset comes from the status line's `rate_limits` instead, when a window
  there reads 100%: see "Quota capture" below.
- The idle-prompt `Notification` ("waiting for your input") also sends
  `halted`, with no `errorKind`. Pressing Esc runs no hook, so an interrupted
  turn never sends `stop`, and the idle prompt is the first thing that fires
  after it. Permission prompts and MCP elicitation forms send `awaiting`
  instead, as does `PreToolUse` for `AskUserQuestion`.

## The hook set

Every registered command ends `--hook-set 4`, and every live signal repeats
the number as `hookSet`, a positive integer (P-D64.3). Set 4 is the fifteen
events `setup` registers today. Set 3 is the thirteen before `PermissionRequest`
and `PermissionDenied`. Set 2 is the eleven before `SubagentStart` and
`SubagentStop`. A command with no flag is set 1: an install from before `StopFailure` and
`Notification` were registered, which never sends `halted` for an API error
or `awaiting` for a permission prompt. The app reads a missing `hookSet` from
`claude_code` as set 1 and names the upgrade command. The plugin's
`hooks/hooks.json` carries the same flag. A hook run from the plugin also
sends `viaPlugin: true`, read from the `CLAUDE_PLUGIN_ROOT` Claude Code exports
to plugin hooks, so the app names `claude plugin update` for those instead.
It's `true` or absent, never `false`. Both are install provenance under
P-D64.3 (register v1.48): read from the hook's own arguments and
environment, display only, and dropped by the emitter if malformed.

Change the registered list and the set moves with it: `HOOK_SET` in
`src/setup.ts`, the plugin's `hooks.json`, and `kCurrentHookSets` in the app.

## Outcome comes from the event, not the payload

Verified against a live Claude Code session (27 Jul 2026), replacing what had
been inferred — and the inference was wrong in a way that silently disabled a
shipped feature:

| | Hook event | Payload carries | Exit code? |
| --- | --- | --- | --- |
| Success | `PostToolUse` | `tool_response` (`stdout`, `stderr`, `interrupted`, `isImage`, `noOutputExpected`), top-level `duration_ms` | **No** |
| Failure | `PostToolUseFailure` | `error` (a string beginning `"Exit code N\n…"`), `is_interrupt`, `duration_ms`; **no `tool_response`** | Only inside the `error` string |

Consequences that shape the adapter (`outcomeForHook` in `@ascenda-one/tool-kit`):

- **The arrival of `PostToolUse` is the success signal** — a failed call never
  reaches it. Nothing needs parsing to know the call succeeded.
- **Registering only `PostToolUse` makes failures invisible entirely**, and
  leaves every outcome `unknown` — which suppresses `compile_error`,
  `ai_tool_call_failed`, and the `outcome: "success"` marker the backend's
  verification and commit boundaries key on. `PostToolUseFailure` is not
  optional.
- **`stderr` is not failure** — successful calls routinely carry it (shell
  notices, tool progress).
- **`is_interrupt` is `cancelled`, not `failure`** — stopped work is not wrong
  work, so an interrupted test run is never a `compile_error`, and `gitAction`
  / milestone facts are only read off `outcome: "success"`.
- Field naming is snake_case throughout: `tool_name`, `tool_input`,
  `tool_response`, `duration_ms`, `is_interrupt`.

Still present in captured payloads and not used: an Edit's
`tool_response.structuredPatch` (real line counts, as opposed to the
`old_string`/`new_string` estimate below).

## Three signals the payload carried and the mapper dropped

`permission_mode`, `model` and `tool_response.userModified` all arrive in
Claude Code's own payloads — the first and third are in this package's captured
fixtures — and until 28 Aug 2026 none of them was read. `ClaudeHookInput` is a
loose `Record<string, unknown>`, so they arrived and were discarded with
nothing raising anywhere.

Why that mattered more than it looks: ingest is a **denylist**
(`ToolPairingService.SanitizeMetadata` strips `prompt`, `response`,
`sourceCode`, `code`, `fileName`, `filePath`, `branch`, `repository`,
`terminalOutput`, and preserves everything else verbatim into `MetadataJson`).
A key a collector sends is a key that gets stored, so **no backend change is
needed to capture any of these** — and a key it does not send is simply history
that was never recorded. Do not add a server-side allowlist to make these
"official": that would invert the denylist into a gate and silently drop every
other collector key already flowing.

The finding behind the work: the retrospective import already carries model,
token and human-correction metrics, so **imported history was richer than the
live stream that costs roughly twenty times the storage.** These three close
the part of that gap the live payloads can actually answer.

| Field | Read from | Rides | Grain |
| --- | --- | --- | --- |
| `autonomyMode` | `permission_mode` | `ai_file_*`, `ai_tool_call_*`, `compile_error`, `editor_verification_activity`, `ai_prompt_submitted`, `ai_correction_prompt`, `agent_loop_long`, `ai_turn_completed` | per event |
| `modelClass` + `modelId` | `model` (optional) | `create_focus_session` | per session |
| `effortLevel` + `effortClass` | `effort.level` | the first mapped event whose payload has it, then the first after a change | per session, plus each change |
| `userModified` | `tool_response.userModified` | `ai_file_edit`, `ai_file_write` | per write |
| `reviewAction` + `reviewOutcome` | the command, read for labels only | `ai_tool_call_completed`, `background_task_ended` | per successful `codex review` or `gh pr review` |

Measured wire cost: 29 B on a tool-call, prompt or stop row; 31 B on a session
row; 48 B on a file row carrying both posture and `userModified`. Against the
179 B/row reclaimed on 26 Aug, the row still shrinks.

None of them mints a new event type. They ride existing events for the
same reason `gitAction` and `milestoneKind` do: a posture, a model and a
correction are facts *about* the call that just happened, not different kinds
of thing happening.

### `autonomyMode` — the permission posture, mirrored

Six documented `permission_mode` values (checked against Claude Code's hooks
reference, 28 Aug 2026). **Each takes its own token, and snake-casing is the
only transformation applied:**

| `permission_mode` | `autonomyMode` |
| --- | --- |
| `default` | `default` |
| `plan` | `plan` |
| `acceptEdits` | `accept_edits` |
| `auto` | `auto` |
| `dontAsk` | `dont_ask` |
| `bypassPermissions` | `bypass_permissions` |
| *anything else* | `unknown` |
| *field not in the payload* | *key omitted* |

`default` is the mode the UI labels **Manual** — it never arrives on the wire
as `"manual"`, and a mapping written from the UI's vocabulary would have missed
the most common posture entirely. Keeping it as `default` rather than renaming
it to `manual` is safe because the fallback is `unknown`: a `default` on the
wire is always a posture Anthropic reported, never one this mapper invented.

Mirroring buys three things a rename cannot: the vocabulary is auditable
against Anthropic's published reference with no translation table, nobody has
to defend a word upstream does not use, and there is no second vocabulary to
keep in step as upstream's grows.

`auto` collides with `trigger`'s `auto`, which means *what initiated this
event*. Accepted and documented rather than dodged: the keys are namespaced and
meaning is per key, so it is legal and readable — but it is a trap for a query
that reads values rather than pairs.

#### Granular at capture, coarse at read

The five-rung ladder this field first shipped with —
`planning`/`supervised`/`edits_auto`/`delegated`/`unsupervised` — **is gone
from the wire.** It mapped both `auto` and `dontAsk` onto `delegated`, and that
collapse is not injective.

That matters because the corpus is effectively immutable: `ToolTelemetryEvents`
has no retention window and no erasure pathway, and imported rows are never
rewritten. Coarsening at capture is therefore indistinguishable from
discarding, and it is the one decision here that cannot be revisited. A reader
can always pool two tokens; no reader can un-collapse one.

The test for any transformation applied at capture is **whether it is
injective**. Snake-casing is (`accept_edits` recovers `acceptEdits`), so it is
safe. Fusing two modes into one rung is not, so it moved to the reader:
`autonomyBand` in `@ascenda-one/tool-kit` derives the same ladder from the
stored token, and those bands are explicitly **not frozen** — changing our mind
there costs a query rewrite rather than a lost year of rows.

- **The mapping is total.** Anthropic's list may grow; an unrecognised value
  becomes `unknown` and is still sent, so a new mode shows up as a rising
  `unknown` count rather than as nothing having changed.
- **Absent is not `unknown`.** Where the payload carries no posture the key is
  omitted, so "this runtime has no such concept" stays distinguishable from
  "we failed to map a value we were given".
- **Not gated on success**, unlike `gitAction`/`milestoneKind`. A failed or
  interrupted call still happened under a posture, and an interrupt is the most
  interesting posture datum there is — a person stepping in.
- **Not sent on `PreToolUse`.** `PreToolUse` and `PostToolUse` are a pair over
  the same call under the same posture, so carrying it once halves the cost on
  the highest-volume event with no information lost. The exception is a call
  that starts and never completes; if that turns out to matter, adding it to
  `mapPreToolUse` is a one-line change.
- **Live-only by nature.** Transcripts do not reliably record permission state,
  so unlike model mix this cannot be recovered by a later import. Every day
  uncaptured is gone.
- **Absent on `SessionStart`** — hence per event, not per session. That is also
  the honest grain: the mode is switched mid-session, and a session summarised
  by one posture would average away the transition this exists to see.

### `modelClass` + `modelId` — the reading, and the record it came from

`anthropic:opus` | `anthropic:sonnet` | `anthropic:haiku` | `anthropic:fable` |
`anthropic:unknown` | `openai:gpt` | `openai:unknown` | `google:gemini` |
`google:unknown` | `xai:grok` | `xai:unknown` | `deepseek:unknown` |
`alibaba:unknown` | `moonshot:unknown` | `zhipu:unknown` | `minimax:unknown` |
`mistral:unknown` | `meta:unknown` | `local:on_device` | `local:unknown` |
`router:auto` | `unknown`.

**Vendor is who trained the model.** A cloud or gateway prefix
(`vertex_ai/`, `bedrock/`, `openrouter/`, `us.`) never changes it, so
`vertex_ai/deepseek-r1` is `deepseek:unknown`. The vendors added in November
2026 have no tiers yet. A local runtime named in the id (`ollama/`,
`lmstudio/`, `llamacpp`) is read first and files as `local:on_device`,
whatever model it ran.

**A delegated choice is its own answer.** `copilot/auto` and Cursor's
`default` record a person handing the model choice to a router; the store then
never writes down which model actually served the turn. A real model ran, so
this is not absence, and no vendor is named, so `<vendor>:unknown` is not
available either — `router:auto` says the true thing rather than dropping the
row into bare `unknown` beside the garbage strings. Matched on the whole id, so
a model whose name merely contains `auto` is unaffected.

**Partial recognition degrades to the vendor, not to nothing.** The classifier
reads vendor and tier as two separate steps, so an Anthropic model whose tier
we have not mapped is `anthropic:unknown`. The day a vendor ships an unmapped
tier name is certain — it is the reason this rule exists — and flat `unknown`
would make those rows indistinguishable from a garbage string, losing the
vendor. Tiers churn on a release cadence; vendors persist, and
vendor-mix-over-time is the reading this field exists to serve. Coarsening
`anthropic:unknown` down to `unknown` later costs a query; inventing the vendor
back costs the rows.

Bare `unknown` therefore means exactly one thing: **the vendor could not be
read either.** `<synthetic>` is a real value in the store, is not a model, and
correctly lands there.

**`modelId` carries the raw slug on the same row, on its own key.** A class is
a lossy derivation written into an append-only corpus, so on its own it cannot
be revised: a row holding only `anthropic:unknown` has lost which model
actually ran. With the slug beside it the coarsening is recoverable, and the
vocabulary can be improved against history rather than only against new rows.
Both keys ship together or neither does.

`modelId` is deliberately **not** the importer's `primaryModel`, and must never
be merged with it. `primaryModel` is the *dominant* model across a whole
imported session; `modelId` is the model at *session open*, and a mid-session
switch is invisible to it. Two different measurements under one key is a column
no reader can interpret — the same error as fusing two provenances into one
rollup row.

Session-grain by necessity. **`SessionStart` is the only live hook that can
carry a model**, and even there the docs do not guarantee it — it is omitted
after `/clear` and on conversation recovery. There is no `$CLAUDE_MODEL`
environment variable, and no other event carries it. So **absence is the normal
case, not an error**, and no surface may treat a missing `modelClass` as an
anomaly. The existing `startup`/`resume` gate is unchanged; it happens to align
with when a model is present at all.

`transcript_path` is on every event, so the model is technically recoverable by
reading the transcript. Deliberately not done: that puts file I/O on a
per-tool-call hot path, against a format the docs say can lag the live
conversation.

Matching is on words, not on whole ids. The tier word survives every form seen
in Claude Code's own store — `claude-opus-5`, `claude-sonnet-5`,
`claude-fable-5`, `claude-haiku-4-5-20251001`, a bare `fable`, and the dated,
Bedrock- and Vertex-prefixed variants — so a point release cannot silently
re-bucket a person's norm table. The vendor is read from more than its tier
words: the family name, the corporate prefix a Bedrock or Vertex id carries,
and, for OpenAI's reasoning line, the bare `o1`/`o3` form that carries no
family word at all. That is what lets an unmapped tier still land under its
vendor.

`modelClass` is a reading; `modelId` is the record. Charts group by the class,
and anything that needs to know exactly which build ran reads the slug.

**Re-sent on a change.** The pair goes out on `SessionStart` every time, and
again on the first mapped event whose payload reports a different model, with
the last slug sent kept in the hook state directory beside the effort level.
Claude Code reports the model on `SessionStart` alone today, so the second
branch waits for a build that adds it elsewhere.

Not uniform across collectors. Codex, Cursor and Windsurf now send the pair
too; the VS Code extension, Copilot CLI and Gemini CLI send none (see each
adapter's mapping doc). So this must never be promised as a cross-collector
field.

### `modelRoute`: who served it

`direct` | `bedrock` | `vertex` | `azure` | `gateway` | `custom_endpoint` |
`local`. Sent beside the model pair. Read from the hook's environment, for
presence only: `CLAUDE_CODE_USE_BEDROCK`, `CLAUDE_CODE_USE_VERTEX` and
`CLAUDE_CODE_USE_FOUNDRY` win, then a route the slug's own prefix names, then
`ANTHROPIC_BASE_URL` being set (`custom_endpoint`). With none of them it is
`direct`. The base URL's value is never read, stored or sent, and neither is
any host, region or account.

### `effortLevel` + `effortClass`: how hard it was asked to think

`low` | `medium` | `high` | `xhigh` | `max` | `unknown`

Claude Code puts `effort: { level }` on tool and turn payloads (`PreToolUse`,
`PostToolUse`, `PostToolUseFailure`, `Stop`; see the captured fixtures in
`examples/`). A headless run of Claude Code 2.1.316 left it off `SessionStart`,
`UserPromptSubmit` and `SessionEnd`. `effortLevel` is that string, trimmed. `effortClass`
is its bucket, from `classifyEffortClass` in tool-kit, the same function the
importer uses on `primaryEffort`. A level outside the table reads `unknown` and
keeps its raw string, so a new setting is never dropped.

Sent on the first mapped event whose payload carries a level, which is
usually `ai_tool_call_started` and not `create_focus_session`, then again on
the first mapped event whose level differs from the last one sent for that
session. A reader that wants a session's level should take the first value it
sees, not look for it on the session-open event. A
session switched from `medium` to `high` with `/effort` sends exactly two
values. The last-sent level lives in `~/.ascenda/state/claude-effort-<session>`
and `SessionEnd` removes it. A hook that maps to no event can't carry a change,
so it goes out on the next one that does.

Both keys or neither. No effort on the payload means no keys, and a reader
treats that as unknown, never as `medium`: Claude Code builds before the field
existed don't write it.

It shares the `model` disclosure family, so the pairing sentence covers it.
Fast mode and extended thinking are the same kind of setting and aren't sent
yet.

### `userModified` — the human correction signal

From `tool_response.userModified` on Edit-family `PostToolUse` payloads. The
one live signal of *correction* rather than production: everything else on a
file event counts what the agent did, and none of it says whether a person then
had to fix it.

`false` is sent, not suppressed — without the negatives there is a numerator
and no denominator, and no correction rate can be computed. Absence still means
the payload said nothing, and a non-boolean value is treated as saying nothing
rather than guessed at, so payload drift degrades to "not collected".

**Read the corpus before trusting a zero.** The import side records this as
`userModifiedEditCount` and had to document that Claude Code never sets it true
in transcripts — a `0` there would have asserted "no AI edit was ever corrected
by hand" when it only meant the store never says so. If the live field turns
out to be inert the same way, an all-`false` corpus is evidence about the
field, not about the work.

### The enum values freeze

Nothing server-side validates metadata vocabulary, so a collector typo becomes
permanent history in an immutable corpus. These values freeze the way
`retrospective` did under P-D28: once emitted they are in the record and cannot
be renamed retroactively. They are provisional pending a decision-register
ratification; the tests in `tests/mapClaudeEvent.test.mjs` spell out every
string deliberately, because the consumer is in another repository and cannot
be typechecked against.

## Acceptance-boundary metadata (`linesChangedBucket`)

`PostToolUse` for `Write`/`Edit`/`MultiEdit` now computes a lines-changed count from `tool_input` (`content` for Write; `old_string`/`new_string` for Edit; summed across `edits` for MultiEdit), buckets it with `bucketLinesChanged` (`@ascenda-one/tool-kit`), and attaches it as `metadata.linesChangedBucket` on the existing `ai_file_write`/`ai_file_edit` event — no new event type. The edited text itself is read only to count lines and is discarded immediately; only the bucket (`"0"` | `"1-10"` | `"10-50"` | `"50-200"` | `"200+"`) ever reaches the wire.

At `"200+"` this is the "substantial accepted change" boundary the Ascenda app's confidence self-report triggers on — the bucket *is* the boundary marker; there's nothing further to emit, since the write already happened.

## Prompt size (`promptSizeBucket`)

`UserPromptSubmit` puts `metadata.promptSizeBucket` on `ai_prompt_submitted`: `"s"` up to 280 characters, `"m"` up to 2,000, `"l"` up to 8,000, `"xl"` beyond. It's the same letter the live bus gets as `sizeBucket`, from the same `bucketPromptSize` (`@ascenda-one/tool-kit`), so the server can size a prompt without the local socket. The text is read to measure it and then dropped. When the payload has no prompt the key is left off.

## SessionStart context injection

Separately from telemetry, `SessionStart` (on `startup`/`resume` only — `clear`/`compact` are mid-session resets, not new sessions) writes a `hookSpecificOutput.additionalContext` JSON payload to **stdout**, inviting the agent to ask what the session should accomplish. This is the only hook in this package that writes anything to stdout; every other hook stays silent.

- Independent of pairing state: the injection happens before config loading, so a broken pairing or no network never suppresses it.
- Opt out with `ASCENDA_DISABLE_INTENTION_INVITE=true`.
- Feeds `session_intention_declared` — but not from here. This hook only asks the question; the semantic event (if the user answers) is the [`ascenda-agent-skills`](../../ascenda-agent-skills/) skill's job, since only the model that saw the answer can judge whether one was actually given. See that package's `docs/EMISSION_CRITERIA.md`.

## Ingest contract

```http
POST /v1/tool-events
Authorization: Bearer <eventWriteToken>
```

Payload fields:

- `consentScope: "ide_telemetry"`
- `provenance: "ai_work_telemetry"`
- `privacyMode: "metadata_only"`
- `source: "claude_code"`

Token renewal (unattended):

```http
POST /v1/tool-events/renew-token
Authorization: Bearer <eventWriteToken>
```

Renewed tokens are persisted under `~/.ascenda/tokens/<toolInstallationId>` (or `ASCENDA_EVENT_WRITE_TOKEN_FILE`).

## Privacy

Metadata-only. Raw prompts are used locally for correction inference only; outbound events carry `reason` and `trigger`, not prompt text.

## Quota capture (opt-in)

Claude Code passes a status line command a JSON document on stdin. For
claude.ai Pro, Max and Ultra accounts it carries `rate_limits`, with a
`five_hour` and a `seven_day` window, each holding `used_percentage` (0 to
100) and `resets_at` (Unix epoch seconds). Either window can be absent, and
the object is absent until the session's first API response.

`setup --capture-quota` points `statusLine.command` at
`ascenda-claude-hook statusline`. That command:

1. reads the input and stores the four numbers and the capture time in
   `~/.ascenda/claude-quota.json` (mode 0600, on this machine only);
2. runs the status line you had before, with the same input, and prints its
   output unchanged. With no previous status line it prints nothing.

Your previous setting is saved to `~/.ascenda/claude-statusline-chain.json`,
and the settings file's first-ever backup sits beside it as
`settings.json.ascenda-backup`. `--dry-run` prints what would change and
writes nothing. `setup --no-capture-quota`, and `uninstall`, put your own
status line back. It's user scope only: a project's `statusLine` setting
overrides the user's, so a project-scope wrapper would need its own chain.

When a usage limit halts a session, the `resumesAt` rule above is unchanged
except for where the time comes from. If a stored window reads 100% and
hasn't reset, its `resets_at` is the answer (the latest one when both are
out), and the six-hour ceiling still applies, so an exhausted weekly window
sends nothing. Otherwise the sentence is parsed as before. Nothing is read
from Claude Code's credentials and no usage endpoint is called.
