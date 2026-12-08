import type { BackgroundKind } from "@ascenda-one/tool-contract";
import { classifyCommand, isVerificationCommand } from "./commandClassifier";
import { commandHeads } from "./commandHeads";

/**
 * What a command left running in the background is there to wait for.
 *
 * Reads the command string only, on this machine, and returns one of four
 * words. When a command does several of these, the last step it's heading for
 * wins: one that watches the checks and then merges is waiting to merge.
 *
 * Polling loops are read as well as plain commands, since an agent often
 * writes `until [ "$(gh pr view 5 …)" = "MERGED" ]; do sleep 30; done`.
 */
export function classifyBackgroundKind(command: string | undefined | null): BackgroundKind {
  if (!command) return "other";
  const value = command.toLowerCase();
  const heads = [value, ...substitutions(value)].flatMap(commandHeads).map(stripLead).filter((head) => !PASSIVE.test(head));

  const polled = heads.some((head) => /^gh\s+pr\s+view\b/.test(head));
  if (heads.some((head) => /^gh\s+pr\s+merge\b/.test(head) || (isCheckScript(head, true) && /\s--merge\b/.test(head)))) return "merge";
  if (polled && /\bmerged(at)?\b/.test(value)) return "merge";

  if (heads.some((head) => /^gh\s+(pr\s+checks|run\s+(watch|view|list))\b/.test(head) || /^glab\s+ci\b/.test(head))) return "ci";
  if (heads.some((head) => /^gh\s+api\b.*\/(check-runs|check-suites|actions\/runs)\b/.test(head) || isCheckScript(head, true))) return "ci";
  if (polled && value.includes("statuscheckrollup")) return "ci";

  if (heads.some((head) => isVerificationCommand(classifyCommand(head)) || isCheckScript(head, false))) return "local_checks";
  return "other";
}

/** Commands that only move around or print, whatever their arguments mention. */
const PASSIVE = /^(cd|echo|printf|cat|tail|head|grep|rg|ls|sleep|git|rm|mkdir|cp|mv|export|set)\b/;

/** What `$(…)` runs. The shell runs it inside double quotes too, where {@link commandHeads} sees only text. */
function substitutions(value: string): string[] {
  return [...value.matchAll(/\$\(([^()]*)\)/g)].map((match) => match[1]);
}

/** Drops the words that can come before a command: loop keywords, `!`, and a shell running a script. */
function stripLead(head: string): string {
  return head.replace(/^(?:(?:until|while|if|then|do|else|time|nohup|bash|sh|zsh|!)\s+)+/, "");
}

/**
 * A script named for checking: `ci-local.sh`, `./scripts/verify`. With
 * `waits`, only one that says it waits on a run elsewhere, like `ci-wait.sh`.
 */
function isCheckScript(head: string, waits: boolean): boolean {
  const program = head.split(/\s+/, 1)[0];
  if (!/\/|\.(sh|py|mjs|js|ts|rb)$/.test(program)) return false;
  const words = (program.split("/").pop() ?? "").split(/[^a-z0-9]+/);
  if (!words.some((word) => /^(ci|checks?|gate|verify|preflight)$/.test(word))) return false;
  return words.some((word) => word === "wait" || word === "watch") === waits;
}
