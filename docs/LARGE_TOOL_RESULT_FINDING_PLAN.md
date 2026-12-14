# Large Tool Result Finding Plan

A tool result stays in context after the model has read it. Every later
request in the session pays to carry it, until a compaction drops it. A few
large results account for most of that carried text: a full test log, a whole
file read to find one function, a fetched web page. The fix is usually a
one-line habit, such as piping a command through `tail` or reading a line
range.

This plan adds the evidence for one more cost finding, **large tool results**,
beside the ones in `docs/SESSION_COST_FINDINGS_PLAN.md`. It follows that
plan's privacy line and its backend rules. Line numbers are against `main` at
`5ee2fac`.

Status: proposed. Nothing is built.

## What the transcripts record

Checked on a developer machine in December 2026: 150 Claude Code transcripts
from seven days, 14,653 tool results, lengths only. Repeated and copied lines
were not removed, so read these as a rough shape.

| Measure | Value |
|---|---|
| Median result | 428 chars |
| 90th percentile | 5,331 chars |
| 99th percentile | 23,021 chars |
| Largest | 72,372 chars |
| Results over 6,000 chars | 1,279 (8.7%), holding 56.9% of all result text |
| Results over 20,000 chars | 194 (1.3%), holding 20.2% |

By tool, the text held in results over 6,000 chars:

| Tool | Results | Over 6,000 | Chars in those |
|---|---|---|---|
| Bash | 8,730 | 1,053 | 11.7M |
| Read | 340 | 116 | 2.4M |
| WebFetch | 187 | 41 | 1.0M |
| MCP tools (all servers) | 3,493 | 27 | 0.5M |

So the signal is concentrated. Under a tenth of results hold over half the
text, and shell output is most of it.

Shape of a result on the wire:

- A `tool_result` item on a user-role line, matched to its call by
  `tool_use_id`.
- `content` is a string (10,554 of the sample) or an array (4,099) of `text`,
  `image`, `tool_reference` and `document` blocks.
- 66 results carried a `<persisted-output>` marker: the runtime had already
  written the full output to a file and left a preview. Confirm the marker's
  exact form on a clean fixture before relying on it; a transcript that
  quotes the marker would match too.
- A transcript records characters, never tokens per result. The cut points
  below are in characters for that reason. 6,000 chars is about 1,500 tokens
  of English or code.

## What exists already

- `receiptToolResultsOf` (`ascenda-history-import/src/subagentReceipts.ts:153`)
  returns each result's `tool_use_id` and its text length. It sums string
  content and `text` blocks, and skips images.
- `claudeCode.ts:1079-1092` already visits every owned tool-result line and
  calls it for the main thread.
- `toolResultCount` ships, but it counts lines (`claudeCode.ts:1080`). A line
  with a parallel batch of results counts once, so it's the wrong denominator
  here.
- `foldToolUses` (`costEvidence.ts:160`) already walks each owned `tool_use`
  item, which is where a call's tool name is known.

## Privacy line

Lengths and counts leave the machine. Content doesn't, and no part of a
result is retained after its length is taken. The tool class is one of five
fixed tokens, chosen from the tool name, so an MCP server's name never ships.

## Collector changes (Claude Code extractor)

In `src/costEvidence.ts`, called from `claudeCode.ts` on owned main-thread
lines only. Register each key in `packages/tool-contract/src/metricKeys.ts`,
family `context`, `readBy: ["diagnostic"]` until the backend reader lands.

1. **Cut points.** `LARGE_TOOL_RESULT_THRESHOLDS = { 6k: 6_000, 20k: 20_000 }`
   characters, beside `DEEP_TURN_THRESHOLDS`. Fixed, so sessions compare
   without the raw series.
2. **Remember each call's class.** In `foldToolUses`, map `tool_use.id` to a
   class: `shell` (Bash), `read` (Read, Grep, Glob), `web` (WebFetch,
   WebSearch), `mcp` (any `mcp__` name), `other`. The map lives only while the
   session is folded.
3. **Fold each result once.** For each item from `receiptToolResultsOf`,
   keyed by `tool_use_id` so a repeated line adds nothing:
   - `toolResultItems`: results seen. The denominator.
   - `toolResultChars`: their total text length.
   - `toolResults6k`, `toolResults20k`: results above each cut point.
   - `toolResultChars6k`: text held in results above 6,000.
   - `shellResults6k`, `readResults6k`, `webResults6k`, `mcpResults6k`: the
     6,000 count by class. `other` is the remainder.
4. **Already offloaded.** `toolResultsPersisted`: results carrying the
   runtime's persisted-output marker. These were trimmed for the model, so a
   high count here is good news and the finding shouldn't fire on them. Ship
   it only once the marker's form is confirmed.
5. **Always ship.** All of these are measured on every transcript, so 0 means
   none. No `…Seen` flag is needed.

Subagent results sit in the subagent's context, not the parent's. Leave them
out of these keys. A subagent count can follow if the main-thread finding
proves useful.

The `claude_code` revision stays where it is. The keys are new, so only the
output hash is re-recorded. The app's Dart extractor
(`claude_code_extractor.dart`) needs the matching change.

## Other agents

Codex rollouts carry tool output as `function_call_output` and
`custom_tool_call_output` items (`extractors/codex.ts:209-213`), and the
extractor already reads the head of each to detect a failure. The same counts
should work there. Check a handful of rollouts for output length and any
truncation marker first, and record what's found here before building.

Copilot CLI and VS Code: not checked.

## Backend rules (asc-core-be, separate PR)

The rules in `docs/SESSION_COST_FINDINGS_PLAN.md` apply unchanged: fail
closed, never inferred, repeat before naming, thresholds from our own data.
Three points specific to this finding:

- **The finding is a share, not a count.** A long session has more large
  results. Fire on `toolResultChars6k / toolResultChars` and on large results
  per hundred, both above cut points set from the distribution across
  consenting users.
- **Name the class.** "Most of it was shell output" is advice a person can
  act on. A bare "large tool results" isn't.
- **Don't price it.** The carried cost depends on how many requests followed
  each result and on cache state, which these counts don't hold. Say what
  share of tool output was large. A dollar or token saving needs the
  per-request series, which is a different change.

## Tests

- A fixture with results of 100, 7,000 and 25,000 chars: `toolResultItems: 3`,
  `toolResults6k: 2`, `toolResults20k: 1`, `toolResultChars6k: 32000`.
- Two results on one user line (a parallel batch) count as two items.
- The same line repeated in a resumed transcript counts once.
- A Bash call's 7,000-char result lands in `shellResults6k`; an
  `mcp__server__tool` result of the same size lands in `mcpResults6k`, and no
  server name appears in the output.
- An array result with one `image` block and 50 chars of text has length 50.
- A subagent transcript's large results add nothing to the session keys.
- `tests/metricVocabulary.test.mjs` passes with every new key registered.

## Done when

- `npm run verify` passes.
- The persisted-output marker's form is recorded here, or step 4 is dropped.
- The Codex check is recorded here, with a yes or no.
- The backend PR is linked, with its cut points and the date they were set.
- The app's extractor change is linked.
- `CHANGELOG.md` has a line in the section for the release that carries this.
