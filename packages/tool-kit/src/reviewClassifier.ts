import type { ReviewAction, ReviewOutcome } from "@ascenda-one/tool-contract";
import { commandHeads } from "./commandHeads";

/** What a review command contributes to an event. Both keys are absent when there's nothing to say. */
export type ReviewFacts = { reviewAction?: ReviewAction; reviewOutcome?: ReviewOutcome };

/**
 * A forge's word for how a pull request review ended, onto the closed list.
 * Total for any reported value: one we don't know is `unknown`, so a new state
 * shows up as a count. `undefined` only when nothing was reported.
 */
export function classifyReviewOutcome(state: string | undefined | null): ReviewOutcome | undefined {
  if (!state) return undefined;
  switch (state.trim().toLowerCase()) {
    case "approved": return "approved";
    case "changes_requested": return "changes_requested";
    case "commented": return "commented";
    default: return "unknown";
  }
}

/**
 * Whether a command was a code review, read from the command alone.
 *
 * Two shapes are recognised: an agent CLI's own review subcommand (`codex
 * review`, `codex exec review`) and a pull request review submitted through
 * `gh pr review`. Only the second has a verdict, and only when a flag states
 * it. An agent review's findings are in its output, which nothing here reads,
 * so it never carries one.
 *
 * Narrow on purpose, like its sibling classifiers. `codex exec "review this"`
 * and `claude -p "review this"` are prompts: calling them reviews would mean
 * reading what the person asked. They stay unclassified.
 *
 * Case is kept, unlike the siblings: gh's `-R` names a repository and `-r`
 * requests changes.
 */
export function classifyReviewCommand(command: string | undefined | null): ReviewFacts {
  if (!command || !/\breview\b/.test(command)) return {};
  let agent = false;
  let found: ReviewFacts | undefined;
  for (const head of commandHeads(command)) {
    const words = withoutEnvPrefix(head).split(/\s+/);
    if (words.includes("--help") || words.includes("-h")) continue;
    if (words[0] === "codex" && isCodexReview(words.slice(1))) agent = true;
    if (words[0] === "gh" && words[1] === "pr" && words[2] === "review") {
      const reviewOutcome = ghVerdict(words.slice(3));
      found = { reviewAction: "pr_review", ...(reviewOutcome ? { reviewOutcome } : {}) };
    }
  }
  // A submitted pull request review is the result; an agent review before it
  // in the same command is how it was reached.
  return found ?? (agent ? { reviewAction: "agent_review" } : {});
}

/** Codex's global options that take the next word as their value. */
const CODEX_OPTIONS_WITH_VALUE = new Set([
  "-c", "--config", "-m", "--model", "-p", "--profile", "-C", "--cd", "-s", "--sandbox",
  "-a", "--ask-for-approval", "-i", "--image", "--add-dir", "--enable", "--disable", "--local-provider"
]);

function isCodexReview(args: string[]): boolean {
  const [first, rest] = nextSubcommand(args);
  if (first === "review") return true;
  return (first === "exec" || first === "e") && nextSubcommand(rest)[0] === "review";
}

function nextSubcommand(args: string[]): [string | undefined, string[]] {
  let i = 0;
  while (i < args.length && args[i].startsWith("-")) i += CODEX_OPTIONS_WITH_VALUE.has(args[i]) ? 2 : 1;
  return [args[i], args.slice(i + 1)];
}

function ghVerdict(args: string[]): ReviewOutcome | undefined {
  if (args.includes("--approve") || args.includes("-a")) return "approved";
  if (args.includes("--request-changes") || args.includes("-r")) return "changes_requested";
  if (args.includes("--comment") || args.includes("-c")) return "commented";
  return undefined;
}

/** `commandHeads` strips lowercase `name=value` prefixes only; its other callers lowercase first. */
function withoutEnvPrefix(head: string): string {
  return head.replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)+/, "");
}
