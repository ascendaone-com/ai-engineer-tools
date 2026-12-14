# Changelog

What changed for someone running these tools, one section per release tag.
The workflow reads the section that names the tag and puts it at the top of
the GitHub Release, with the merged-PR list generated underneath — so a tag
with no section here fails before anything is built. Write the section first;
see [RELEASING.md](./RELEASING.md).

Rules for what goes in a section: what a user of the CLIs, the extension or
the plugin will notice, in their terms. Nothing about backend state, deploy
targets, error counts or internal resource names — this repository is public.

## v0.1.53

### One copy of each Claude Code event, plugin or `setup`

A machine with both the Ascenda plugin and `setup`'s hooks sends each Claude
Code event once. `setup`'s copy stands down for any event the plugin
registers, as long as the plugin is enabled and its hooks have run in the last
day. Until now both copies sent, each with its own event id, and counts per
hour came out doubled. On one machine, 438 of 584 events in a day arrived
twice.

- **`remove-hooks` is new.** It takes `setup`'s entries out of Claude Code's
  settings and keeps your pairing, the plugin and everyone else's hooks.
  `uninstall` is the wrong tool here, since it clears the pairing the plugin
  sends with.
- **`doctor` and `status` say when both are registered,** and name
  `remove-hooks`. `status` exits non-zero until it's fixed.
- **The plugin says so once.** A `setup` install older than this release
  keeps sending, so the plugin's first new session adds a one-line note with
  the same command.
- **`setup` warns** when the plugin is already installed and enabled.

A plugin whose hooks can't start, say because `node` isn't on the PATH Claude
Code was launched with, leaves `setup`'s copy sending. That's why the rule
waits for proof the plugin's hooks run.

```bash
npx @ascenda-one/claude-code-hooks remove-hooks
```

## v0.1.52

The Claude Code hooks have a new command, `watch`. It's opt-in. The hooks
don't need it and don't change.

### How long until your agents are done

```bash
npx @ascenda-one/claude-code-hooks watch
```

One line in your terminal says roughly how long until every agent you have
running is done, across all your paired machines, and whether one is waiting
on you. It checks your Ascenda account every 5 seconds and redraws in place.

- **The title carries the figure.** The terminal title shows the short form,
  `~13m`, so Windows Terminal puts it on the taskbar button while the window
  is behind others.
- **The bell rings twice at most.** Once when an agent starts waiting on you,
  and once when everything is done.
- **A second line, in amber, when something needs fixing.** A collector too
  old to report a turn that stops early, with the exact `setup` command that
  updates it. Nothing heard from any installation in two weekdays. Or this
  machine's hooks not registered.
- **It says when it can't reach Ascenda,** and keeps trying, backing off up
  to a minute between attempts.

`watch` needs a paired install, since the estimate comes from your account.
On an unpaired or local-only install it says what it's for and offers to run
`pair`, which creates the account. Nothing is sent until you say yes.

It respects `NO_COLOR` and prints plain lines when its output isn't a
terminal. `watch --once` prints one reading and exits. Ctrl-C puts the title
and the cursor back.

## v0.1.51

Claude Code's hooks now tell the Ascenda Flow app when a background task has
reported back.

### A long run keeps its clock

When a build or a test suite finishes and wakes the agent, the app can carry on
timing the same run. It used to look like a new prompt, so a run 40 minutes in
could show about three minutes left.

The signal gains one field, `fromBackground`. It's `true` or absent, and it
stays on your machine. You'll need a Flow app build that reads it.

## v0.1.50

The Claude Code hooks now report how a turn ended, not only that it did.

### A halted turn gets an event of its own

When a usage limit or an API error stops Claude Code mid-turn, the hooks
send `ai_turn_halted`. Until now that turn showed a start and never an end,
so it looked like work still in progress.

The event says which kind of stop it was: `errorKind` is `rate_limit` for a
usage limit and `error` for anything else. It comes from the payload's error
field. The message isn't read for it, and it doesn't leave your machine.

On a usage limit, `resumesAt` says when Claude Code will pick the turn back
up, in epoch seconds. It's sent only when Claude Code is set to carry on by
itself (`autoContinueAtUsageLimit`) and the reset is within six hours.

### Background tasks at the end of a turn

`ai_turn_completed` carries `backgroundTasks`, the number of shells,
subagents and monitors still running when the turn stopped. A turn can end
while its work carries on, and this is how the event says so. Older Claude
Code builds that don't list background tasks send no count at all.

### Waiting on CI, a merge or a long test run

When a background command finishes and wakes the agent, the hooks send
`background_task_ended`. `backgroundKind` says what it was for:
`local_checks`, `ci`, `merge` or `other`. `runMs` is how long it ran, and
`waitMs` is how much of that your agent spent idle. The label is picked on
your machine and the command stays there.

It works with `gh pr checks --watch`, `gh run watch`, `gh pr merge`, polling
loops built on them, and scripts with names like `ci-wait.sh`. A command that
finishes while the agent is busy with something else sends nothing.

### Background results are recorded when they're known

- A background test, lint or build reports pass or fail when it finishes. It
  used to count as a pass the moment it launched.
- `gh pr merge --auto` doesn't count as a merge. It only asks GitHub to merge
  later.
- A background command finishing isn't counted as you coming back. Time spent
  on a CI run could show up as time the agent waited for you.

The pairing disclosure names all of these additions.

If you installed the hooks with `setup`, run `setup` again to get this
release's hook code. Plugin installs pick it up on their daily sync.

## v0.1.49

Plugin 0.4.0 adds a fifth skill, `ascenda-founder-moments`, and the Codex and
Cursor hooks can record which lines each tool call changed, as the Claude Code
hooks have since v0.1.48. The extension is unchanged.

### Your weekly focus, at the moments it matters

If you've set a focus for the week in the Flow app, along with a few rules
of your own, the agent now asks Flow at three points whether it has
something to say: when a session starts, when you start something that
looks like a new project, and just before it launches another agent.

- **Flow decides.** Most of the time the answer is nothing, and the agent
  carries on. Flow keeps its own limits: at most one prompt a day you didn't
  ask for, and one a day per rule.
- **The words are Flow's.** When there is a prompt, the agent shows it
  exactly as Flow wrote it, with its options, once. It adds no advice of its
  own.
- **Your answer counts.** Go ahead past a rule and Flow records that you
  did. Park an idea and Flow saves it with a line on where it came up. The
  agent says it's saved only when Flow confirms it. If Flow can't save it,
  you get the note to copy.
- **Off means silent.** Without the Flow app running, or with the feature
  off, the skill does nothing and says nothing.

Plugin installs update with `claude plugin update ascenda@ascenda-one` once
the new version is pinned.

### Per-call file capture in Codex and Cursor

The capture the Claude Code hooks gained in v0.1.48 now runs in the Codex and
Cursor hooks too: around each tool call that can write, which lines of which
files changed, and separately what changed between calls. Same rules: on this
machine only, keyed hashes only, nothing on any event, off until you turn it
on.

- **One switch for every agent.** `ascenda-codex-hook capture on` and
  `ascenda-cursor-hook capture on` flip the same switch as
  `ascenda-claude-hook capture on`, and `off` from any of them deletes every
  agent's records. Each record says which agent's call it was.
- **Codex** records around `PreToolUse` and `PostToolUse`. A patch is seen
  through its working directory's repository, so a patch to a file in another
  repository counts as a change made outside the calls.
- **Cursor** records around `preToolUse`, `postToolUse` and
  `postToolUseFailure`, which cover edits and shell commands alike.

Setup installs get the new hook code by running `setup` again for each agent.

## v0.1.48

The Claude Code hooks can record, on your machine only, which lines each tool
call changed. It's off unless you turn it on. Nothing else changes.

### Per-call file capture, off by default

Run `ascenda-claude-hook capture on` and, around every tool call that can
write, the hooks note which lines of which files changed in the working tree.
Shell commands count as much as the edit tools: a `sed -i`, a heredoc, a
formatter or a `git apply` shows up the same way. Changes made between calls,
by you or another tool, are recorded separately, so a later commit can be
traced to the call that wrote each line, or to neither.

- **Nothing leaves your machine.** No capture value is put on any event, and
  a test fails if one ever is.
- **Nothing is kept in clear.** Paths and lines are stored only as keyed
  hashes under a salt of their own in `~/.ascenda/capture`. No file contents,
  no file names, no commit or branch names.
- **It stays out of the way.** Repositories in iCloud Drive, a cloud storage
  folder, or a synced Desktop or Documents folder are skipped, so a capture
  never downloads an offloaded file. Folders that aren't git repositories are
  skipped too. On a 3,000-file repository, a capture adds about 40 ms to the
  hook (median, 64 ms at the 95th percentile).
- **It tidies itself.** Records older than 120 days go first, and the folder
  is held under 256 MB. Only capture files are ever removed.
- **Off deletes it.** `capture off` stops at once and deletes every record and
  the salt. `capture status` says what it holds, and `capture report` counts,
  for a repository's default branch, which committed hunks a call wrote.

If you installed the hooks with `setup`, run `setup` again to get this
release's hook code. Registrations update themselves since v0.1.47, but the
code they run doesn't. Plugin installs pick it up on their daily sync.

## v0.1.47

Hooks installed with `setup` now keep their own registration up to date.
The extension and the plugin are unchanged.

### New events reach existing installs

Once a day, the first hook that runs from `~/.ascenda/bin` checks each
settings file it's registered in. If a file is missing an event this release
handles, or an older release wrote it, the hook re-applies its own entries,
the same way `setup` does. Until now, an event a release added, such as a
failed tool call or a permission prompt, only fired after someone ran
`setup` again.

- **It's local.** Nothing is downloaded, and the bundle that runs doesn't
  change. A newer release still comes from `setup`.
- **Your hooks stay yours.** Entries that aren't Ascenda's are left where they
  are, an event you removed stays removed, and a file with none of ours left
  in it isn't touched.
- **`doctor` shows it.** A new Hook versions section lists the installed
  bundle against the CLI, which release wrote each registration, and anything
  missing. `status` gains a `hook refresh` line.
- **You can turn it off.** Run `setup --no-hook-refresh`, or set
  `ASCENDA_DISABLE_HOOK_REFRESH=true`.

In Codex, a newly added event waits for your approval under `/hooks`, as it
does after `setup`.

## v0.1.46

The hook CLIs notice a hook bundle that's gone missing, and the Claude Code
hooks time the questions an agent asks you. The extension and the plugin are
unchanged.

### Questions are timed

When Claude Code asks you a multiple-choice question, the hooks now record how
long it waited for your answer. It's the same wait-ended event that permission
and input prompts already send, with `question` as its kind. The tool raises
no notification, so the clock runs from the tool starting to the tool
finishing.

- **A dismissed question still counts.** The tool fails, and that ends the
  wait too.
- **Several questions at once** report one wait, marked as a lower bound.
- **A new prompt** ends an open question as an upper bound, since Esc looks
  the same.
- Codex isn't timed. Its approval hook fires after the tool's own start hook,
  and nothing fires when you answer, so there's no honest end to measure.

### A missing hook bundle is reported once

Each agent's hooks run a small launcher in `~/.ascenda/bin`, which starts the
bundle beside it. If the bundle is deleted and the launcher stays, the hooks
now stay quiet, and Claude Code shows one line at session start naming the
file and the command that restores it. Before, Node printed a stack trace on
every tool call.

- **`status` and `doctor` check the bundle.** Both name the missing file and
  exit non-zero. `status` used to pass on the launcher alone.
- **The fix is `setup`.** Run it again.
- An existing install picks this up the next time `setup` runs, which is when
  the launcher is rewritten.

## v0.1.45

The Claude Code hooks CLI works out how long you were kept waiting, tags each
session with the account it ran under, and gains an opt-in quota capture.
Codex questions and approvals read as waiting on you, and live signals carry
when the agent process started. The extension and the plugin are unchanged.

### Usage-limit holds can use the real reset time

`setup --capture-quota` is a new opt-in. It wraps your status line so Claude
Code's 5-hour and 7-day usage numbers are kept on your machine, and the
status line itself looks the same. `--dry-run` shows the change, the first
backup of your settings file is kept, and `--no-capture-quota` puts your own
line back.

When a limit halts a session and a stored window is at 100%, the hold's
`resumesAt` is that window's reset. Without it the hold is read from the
message text as before. The numbers stay in `~/.ascenda/claude-quota.json`.

### Codex questions and approvals aren't work

When Codex stops to ask you something, or to approve a command or a patch, the
gauges now read it as waiting on you. Away Mode no longer counts it as load.

- **Live.** The five Codex tools that open a question or an approval gate
  (`request_user_input`, `request_permissions`, `exec_approval_request`,
  `apply_patch_approval_request`, `elicitation_request`) send `awaiting`, the
  way Claude Code's question tool does. `request_user_input_async`, the name
  recent Codex builds write, is treated the same.
- **Imported history.** The minutes between one of those calls and what
  follows it are left out of active time. Re-import to pick up the change.

### How long a wait lasted

Claude Code tells the hooks when it stops to ask you something, and never
when you answer. The hooks now work out the end themselves and send
`supervision_wait_ended` with `waitMs`.

- **The end is the next hook that needs an answer first.** A permission
  prompt ends at the tool call it was for, or at its denial. An idle prompt
  ends at your next message.
- **Parallel prompts say so.** When several were open at once, the event
  carries `waitConfidence: lower_bound`. A prompt closed by your next message
  carries `upper_bound`, because an interrupt looks the same. A wait the
  turn's end cancelled sends nothing.
- **One idle pause counts once.** Repeat idle notifications inside a minute
  fold into the first, and only the first sends `supervision_interruption`.
- Nothing about the tool, the command or the message leaves your machine. The
  setup disclosure now mentions the duration.

### Live signals carry when the agent process started

- **`pidStartedAt` rides with `pid`.** It's the process start time in epoch
  milliseconds, read with `ps`. A reader that wants to close a session killed
  by Ctrl-C or a closed terminal can check the pid and this time together, so
  a recycled pid isn't mistaken for the agent. Absent when the read fails.
- **Nothing changes for existing readers.** The field is additive and sent
  only where `pid` is.

### Two Claude accounts on one machine stay apart

Every Claude Code event and imported session now carries `accountKey`, a
salted digest of the config folder and the plan tier. A work profile and a
personal one get different keys.

- **Only the plan tier is read.** That's `organizationRateLimitTier` from
  `.claude.json`. No token, email or account id is opened, hashed or sent.
- **Extra profiles are found.** `setup` registers the hooks in each
  `~/.claude-<name>` folder that has a `projects` dir, and the history import
  reads them even when `CLAUDE_CONFIG_DIR` isn't set. `uninstall` removes them
  again.
- **The key can't be traced back.** The machine salt keeps it from being
  compared across machines or reversed to a path.

## v0.1.44

Plugin 0.3.3: work signals read a second line on the day's intention, and
the faster plugin hooks from v0.1.43 reach plugin users. The CLIs and the
extension are unchanged.

### An intention can have a second line

The Flow app's morning card can now hold an "And if there's time" line beside
the main one. Its local `get_plans` tool passes it to the agent as `roomFor`,
and the work-signals skill reads it.

- **The second line is scope you allowed in advance.** Moving onto it isn't
  drift, so it never reports `goal_drift_detected`.
- **Drift means outside both lines.** That's the only time the event fires.
- **Starting the second line early gets one question at most.** If the agent
  sees you turn to it before the first looks done, it may ask whether that's
  deliberate, once a session. The question sends nothing. Saying yes is a
  declared scope change, same as before.
- **One line works exactly as it did.** An intention without a second line,
  or an app version that doesn't send one, gets the same behaviour as today.
  No work signal carries either line's text, and the agent never learns
  whether a line landed.
- Every work signal now carries `skillVersion` `1.1.0`.

### Faster plugin hooks after `setup`

- **Now in the plugin.** v0.1.43 taught the plugin to run the hooks `setup`
  installed until its own copy arrives. Plugin 0.3.2 carried that change,
  and 0.3.3 includes it.

## v0.1.43

Corrected import figures for Codex and Claude Code, Claude Desktop Cowork
sessions, a bounded staging folder, and an update check that tells you what
changed.

### History import corrections

- **A re-run corrects what it sent.** Each imported session now carries the
  version of the reader that produced it. When a later release reads a store
  better, running the import again replaces that session's earlier figures.
  The summary counts those sessions as `revised`.
- **Codex tokens mean what they mean everywhere else.** `inputTokens` is
  uncached input. Cache reads go in `cacheReadTokens` and cache writes in
  `cacheCreationTokens`, so the three add up to the whole input. Expect Codex
  input figures to drop on the next run. Older rollouts that never recorded
  cache writes send no `cacheCreationTokens`.
- **Codex drift warnings are quiet again.** Current rollouts write
  `token_usage_record` and `item_completed` lines, and the import knows both.
  A rollout found under both `sessions/` and `archived_sessions/` is read
  once, and large rollouts are read as a stream.
- **Resumed Claude Code sessions count each line once.** A resume replays
  earlier lines into the same transcript. Those repeats used to count again,
  so resumed sessions now report fewer tool calls, tool results, failures and
  API errors. A forked subagent counts only its own lines.
- **Claude Desktop Cowork sessions are found.** On macOS the import reads
  them from Claude Desktop's own folder and marks them with
  `clientName: "claude-desktop-cowork"`.
- Two imports finishing at the same moment both succeed. One used to exit
  with `ENOENT` on a `.tmp` file.
- **Staging keeps its two newest runs.** Each run leaves an `events.jsonl`
  under `~/.ascenda/history-import/staging/`, about 200 MB on a busy machine,
  and every one used to stay forever. Each run now removes run directories
  older than the newest two, and prints `staging on disk` beside the
  archive's size. `--keep-staging` skips the cleanup at the end. The archive
  is never touched.

### Codex usage limits, for the desktop app

Codex writes its own usage-limit readings into every rollout. The import now
reads them for the desktop app and sends none of them.

- **What the app gets.** Each Codex session's highest five-hour and weekly
  percentages, the window sizes as Codex reported them, and whether and when
  a limit was hit. Day slices carry each day's own peaks.
- **What stays unread.** The plan name, credits and limit ids.
- They describe your account's allowance, not the work, so they stay on your
  machine. Codex hooks don't read them.

### Counts for spotting avoidable spend

Claude Code sessions in the import now carry counts that show where a
setting costs more than the work needs:

- skills listed and skills used
- MCP servers loaded, used and failed
- fast-mode turns, on the main thread and in subagents
- turns past 200k and 400k tokens of context
- subagents on a premium model, with each subagent's model class

Names stay on your machine. Only counts and model classes are sent. A
session whose transcript didn't record a family sends none of its keys, so a
missing count means unknown, not zero.

### Hear about a new release

- **The note says what changed.** When a newer release is out, the note at
  the start of a session and the `latest` line in `status` carry a sentence
  or two from that release's notes, so you can judge whether it's worth the
  restart.
- **A paired install checks for a newer release once a day.** After the
  background sender has sent your events, it fetches the release manifest
  from GitHub. The request carries nothing about you. `status` shows what it
  found on a new `latest` line, for every agent's hooks.
- **Claude Code tells you once.** The first session after a release starts
  with a one-line note naming the release and the command to run. If your
  install is older than the oldest release still supported, the note comes
  back every session until you update.
- **Plugin installs hear about hooks.** The plugin already copies the newest
  release from npm once a day, so its note only comes when a release adds
  hooks its `hooks.json` doesn't register yet. That note names
  `claude plugin update`.
- An unpaired install never checks. Set `ASCENDA_DISABLE_UPDATE_CHECK=true`
  to turn the check off.

### Faster plugin hooks after `setup`

- **The plugin uses the hooks `setup` installed.** Until the plugin's own
  copy of the hooks arrives, each hook runs the bundle in `~/.ascenda/bin`
  in-process. Those events used to go through npx. On an M-series Mac a
  `PostToolUse` event took 0.04 s and 59 MB, down from 0.49 s and 135 MB.
- **The plugin's copy still wins.** It's refreshed daily, and the `setup`
  copy is only as new as your last `setup` run. A `setup` bundle older than
  0.1.33 is skipped.
- It reaches you with the next plugin update.

### The effort setting, beside the model

- **Claude Code hooks send the effort level.** The first event that reports
  it carries `effortLevel`, the word Claude Code reported (`medium`, `high`,
  `xhigh`), and `effortClass`, its bucket. That's usually the first tool call:
  Claude Code leaves effort off session start and prompts. Switch with
  `/effort` partway through and the next event carries the new level.
  Unchanged levels aren't repeated.
- **The history import reads it too.** Claude Code and Codex sessions get
  `primaryEffort`, the level most of the session ran at, and the import adds
  `effortClass` beside it. The desktop app also gets `effortChanges`, each
  switch in order. That list stays on your machine.
- Older Claude Code transcripts don't record effort. Those sessions carry no
  level at all, which means unknown. It doesn't mean `medium`.
- Effort counts as part of the model setting. The setup disclosure's model
  line now mentions it, and no new consent is needed.
- Codex hooks don't report effort, so live Codex events don't carry it yet.

### Git housekeeping stops counting as rework

The hooks tag each git command an agent runs, and three tags (`revert`,
`reset_hard`, `restore`) mean work was thrown away. Several everyday commands
were getting one of them by mistake.

- **Redirects are ignored.** `git checkout -q main 2>/dev/null` and
  `git checkout dev 2>&1 | tail -1` are branch switches. The `2>/dev/null`
  used to be read as a file path, which made both of them a `restore`.
- **Picking a side of a conflict is fine.** `git checkout --ours <path>`,
  `--theirs`, and the same flags on `git restore` resolve a merge.
- **Porting a file from another branch is fine.** `git checkout main -- <path>`
  and `git restore --source origin/main <path>` bring a file across. Taking
  it from `HEAD` or an ancestor, as in `git checkout HEAD~1 -- <path>`, is
  still an undo and still counts.
- **Unchanged:** `git checkout -- <path>`, `git restore <path>` and
  `git reset --hard`. A hard reset to `origin/<branch>` counts too, since the
  command alone can't show whether there was local work to lose.

Hooks installed with `setup` don't update themselves. Run your tool's
`setup` again to pick this up.

### More model vendors, and who served the model

- **Seven more vendors have names.** DeepSeek, Alibaba (Qwen), Moonshot
  (Kimi), Zhipu (GLM), MiniMax, Mistral and Meta (Llama) now get their own
  `modelClass`, such as `moonshot:unknown`. They used to be bare `unknown`.
- **Vendor means who trained it.** `vertex_ai/deepseek-r1` is DeepSeek's
  model. It used to file under Google. A model run by Ollama, LM Studio or
  llama.cpp files as `local:on_device`, so `ollama/gpt-oss` isn't counted as
  hosted GPT.
- **`modelRoute` says who served it**, as one word: `direct`, `bedrock`,
  `vertex`, `azure`, `gateway`, `custom_endpoint` or `local`. Claude Code
  hooks read it from whether its Bedrock, Vertex, Foundry or base-URL settings
  are set. The import reads Codex's provider and the slug's own prefix. No
  URL, host or region is ever read past "is it set", and a provider you named
  yourself goes out as `custom_endpoint`.

### The model on more hooks, and when it changes

- **Codex, Cursor and Windsurf hooks send the model.** Codex reads the slug on
  every payload, Cursor its `model_id`, and Windsurf the picker label. It rides
  on the first event and again when the model changes. Claude Code works the
  same way now. Copilot CLI and Gemini CLI hooks don't carry a model, so they
  send none.
- **The import keeps the whole model mix.** Claude Code and Codex sessions get
  `modelTurns`, the turns on each model, capped at eight models.
- **Failure rates that divide.** `mainThreadToolCallCount` and
  `mainThreadToolFailureCount` count the session's own calls and failed calls
  on one basis. `toolFailureCount` still includes subagents and API errors.

## v0.1.42

### Join a squadron from the terminal

- **`npx @ascenda-one/claude-code-hooks squadron <ref>`** joins a squadron by
  its booking reference. It shows the squadron, its mission and what joining
  shares, then asks. Not now is the default.
- **Your seat.** `--callsign`, `--aircraft` and `--colour` pick it. Leave them
  out and it suggests a callsign and asks for the rest. The confirm page can
  change any of them.
- **Not paired yet?** It pairs first, then joins.
- It needs a terminal. Piped or scripted, it stops before sending anything.
- After the confirm it prints the date sharing ends.

### A rough size for each prompt

- Every hooks adapter now adds `promptSizeBucket` to `ai_prompt_submitted`:
  `s` up to 280 characters, `m` up to 2,000, `l` up to 8,000, `xl` beyond.
  The letter is all that's sent. Never the prompt, never its length.
- The setup disclosure says so before you pair.
- Codex now also reads the prompt from `message`, so its prompts get a size
  too.

## v0.1.41

### Git history is your choice, made on the confirm page

- **The page asks, unticked.** When a study join includes the history
  import, the confirm page has a box for git history. Before the link,
  `participate` and `join` print one line saying what it would send: commit
  times, size buckets, files changed, and whether each commit is a merge. No
  messages, paths, names or emails.
- **`participate` follows your answer.** After the join it reads which stores
  your grant covers and adds `--git` to the backfill only when git is one of
  them. The summary has a `Git` line that says whether git went in, and why.
  If you granted git somewhere else first, that counts too.
- **A re-run asks the server again.** The grant can change after you join, so
  `participate` reads it fresh each time. If the server can't answer, it uses
  the last answer saved in `~/.ascenda/participation.json`.
- **`import --git --ship` without the grant.** The server refuses the
  commits. The importer says git wasn't granted, prints the command to join
  again and tick the box, and ships your other stores anyway.
- **`schedule install` checks once.** The job includes `--git` only if your
  grant covers git when you install it. Change the grant later and you'll
  need to run `schedule install` again. `schedule status` shows which.
- The local dev server offers the box, takes the choice on confirm, reports
  `importStores`, and refuses git history that isn't granted.

### A hooks adapter for GitHub Copilot CLI

- **`npx @ascenda-one/copilot-hooks setup` registers ten Copilot CLI hooks**
  in `~/.copilot/hooks/ascenda.json`: prompts, tool calls, file writes and
  edits, test and build runs, compaction, subagents and turn ends. Copilot
  loads every file in that folder, so setup owns this one. It writes it
  whole, and `uninstall` deletes it. `$COPILOT_HOME` moves it, and
  `--scope project` writes `.github/hooks/ascenda.json` instead.
- **Batched tool calls count one by one.** Copilot sends a batch of tool
  requests in one `preToolUse`, and each gets its own event.
- **Still open: which Copilot runtimes load the file.** The standalone CLI,
  the CLI under VS Code's agent host and VS Code's own chat haven't been
  checked on a clean machine. Until they are, the README doesn't list Copilot
  as covered.
- **`doctor` shows which runtimes ran the hook.** After one short Copilot
  session it lists each runtime from the last 7 days, whether our hook ran
  there and whether it failed. It reads hook counts and outcomes from
  Copilot's session logs, never a prompt.

### The agent asks Flow before offering one change in a session

- **A fourth skill in the Claude Code plugin, `ascenda-in-session-moves`.**
  When the agent has just seen one of five patterns in the session, it asks
  the Flow app on your own Mac whether it may offer the change that answers
  it. The patterns: three or more different approaches to one problem with
  none working, the work drifting from the goal you stated, about twenty
  minutes with no passing run or commit, a change of 200 or more lines just
  accepted, and a session past two hours whose context has compacted.
- **Flow decides.** It says no when you've asked for nothing to be offered,
  when it's already asking you something today, or when you set that change
  aside. Otherwise it hands back one change and its question. The agent says
  what it counted in the session, quotes your own figures as Flow gives them,
  and asks the question once, at the next stopping point. A no, or carrying
  on, ends it for the session.
- Nothing about the offer or your answer is stored or sent. Needs the Flow
  app with `get_in_session_move` on its local server and an agent paired with
  the *Demand & workload* scope. Without either, the skill is silent.
- Plugin installs update with `claude plugin update ascenda@ascenda-one`.

### Fixes

- **A lost token gets reported even with the event log on.** When a paired
  install's token file is gone, the hook writes the event to your log and
  prints `Missing ASCENDA_EVENT_WRITE_TOKEN`. With `ASCENDA_EVENT_LOG_FILE`
  or `setup --event-log` set, it used to write the log and say nothing.
  Every adapter does this now.

## v0.1.40

### Pairing names the tool, not the machine

- **A pairing request carries the tool's name and a random installation id,
  and nothing else.** It used to add the machine's hostname to the label, and
  a hostname often holds a person's first name. The installation id is what
  tells two installs of one tool apart, so the label doesn't need to. This
  covers every collector: each CLI agent's `setup`, `participate`, and the
  editor extension's **Ascenda: Connect App**.
- **Earlier pairings keep the label they were made with** until you pair
  again. Nothing else about them changes.

## v0.1.39

### `setup` always shows its link

- **The link and the study notice print before setup starts waiting.** They
  used to print only after the first check came back unconfirmed, so a pairing
  confirmed quickly could finish without ever showing them. Both `participate`
  and each agent's own `setup` are fixed.

### One confirm for the first agent in `participate`

- **Pairing and joining happen in one visit.** `participate <code>` sends
  your code with the first agent's pairing. Open the link, check the
  organisation and what you'd share, confirm, and the agent is paired and the
  study joined. Declining refuses both.
- **Other agents pair on their own.** They don't carry the code, since the
  join is yours and not theirs. Two unpaired agents take two confirms, down
  from three.
- **No typed code for that pairing.** The app turns a typed code away for a
  pairing that carries a join, so only the link is printed.
- **An older server still works.** If the pairing response has no `studyJoin`,
  `participate` pairs the agents as usual, then joins with the separate
  question and one more confirm. A re-run on a joined machine asks for
  nothing.
- **A refused code still pairs.** A code that isn't found, has nothing live,
  or names the wrong mode is reported in the summary. The agent pairs without
  the study.
- The local dev server takes the code on a pairing too, so you can try the
  flow without a backend.

### Which operating system

- Events now include the operating system the collector runs on (`darwin`,
  `win32`, `linux`, `wsl` or `other`), and nothing more specific. WSL counts
  as its own value, since it runs on a Windows machine.

## v0.1.38

### Confirm in a browser

- **`setup` and `pair` print a link.** Open it, sign in, and the pairing is
  confirmed. You don't need the Mac app. The 6-digit code still works in the
  app, and it's printed on the next line.
- **`join <code>` prints a link too.** It opens a page that shows the study,
  then asks you to confirm or decline. The app takes the same code.
- Study mode itself still needs the app. `join` offers Report mode only, as
  before.
- Against a server without these pages, like the local dev server, both
  commands name the app, as they did.

### History import without the Flow app

- **`ascenda-history-import import --ship` finds your pairing.** It reads
  `~/.ascenda/credentials.json` and the token the hooks' `setup` or `pair`
  wrote, so a machine with no Flow app and no exported variables can ship.
  Variables still win over the files, and the new `--installation-id`,
  `--token-file` and `--api-base-url` flags win over both.
- **Tokens get renewed before they expire.** With under 21 days left the
  importer rotates the token and saves the new one where the hooks read it. An
  expired token stops the run in the first second with the `pair` command to
  fix it. Nothing has been read or copied by then.
- **`schedule install` sets up a recurring import.** It writes a launchd agent
  on macOS and a systemd user timer on Linux, every 14 days unless you say
  `--every`. On Windows it prints the `schtasks` line. `schedule status` and
  `schedule remove` do what they say.
- Claude Code deletes transcripts after 30 days unless `cleanupPeriodDays` says
  otherwise, so `schedule install` won't accept an interval the retention
  can't cover twice. `fix-retention --apply` lifts the limit. So does
  `--override-retention`.
- **A refusal for consent now says where to fix it.** The message names the
  web as well as the Flow app. A store left out of your grant is skipped and
  named while the other stores keep shipping.
- Without the Flow app the import prints "no Flow app on this machine, none
  needed" where it used to say a container was missing.

### One command to take part in a study

- **`participate <code>` sets a machine up for your organisation's study.**
  Run `npx -y @ascenda-one/history-import participate <code>` with the code
  your organisation gave you. It finds Claude Code, Codex, Cursor, Windsurf
  and Gemini CLI, installs each one's hooks for every project and pairs it,
  joins the study in Report mode, and sends the history already on the
  machine. No desktop app needed.
- It tells you up front how many browser confirms it needs: one per agent
  that isn't paired yet, then one for the study. Each is announced before its
  code appears.
- Claude Code deletes transcripts after 30 days. `participate` shows the
  setting it would change and asks first. `--fix-retention` and
  `--keep-retention` answer for you.
- The history is sent only when the study granted importing it. Otherwise
  the step is skipped, and the summary says why.
- Run it again to finish a half-done setup. Paired agents stay paired, a
  study you joined isn't joined twice, and history already sent comes back as
  already there.
- The summary at the end lists which agents are collecting, the study and its
  window, Claude Code's retention before and after, and how many events were
  accepted or already there.

### History import

- `import --summary-json <file>` writes the closing summary as JSON too.
- A missing pairing during `import --ship` is reported in the summary, after
  the stores are read. It used to end the run before the summary printed. An
  expired token still stops the run before anything is read.

### Local dev server

- Historical events need the history-import consent, which a confirmed join
  that carries it grants. Start the server with `historicalImportLease: false`
  to begin without it. It's on by default, so `import --ship --local` works
  as before.
- The batch door answers `duplicate` for an `importKey` it has already
  stored, and returns a result for every event in the batch.

### History import: compactions and commits

- **Each compaction gets its own row.** `ascenda-history-import` now writes a
  `context_compression_manual` or `context_compression_auto` row for every
  `compact_boundary` in a Claude Code transcript, stamped when it happened.
  Before, a session wrote one row per kind at its last timestamp. Each new
  row carries `compactionOrdinal`, its place in the session.
- **If you imported before, run it again.** The new rows are added beside the
  old session-end ones; nothing is removed. A reader can tell the old rows by
  their missing `compactionOrdinal`.
- **`import --git` reads commit history.** Off unless you pass it. It looks
  only at repositories your agent sessions ran in, and sends your own commits
  as time, size buckets, files changed and merge or not. No messages, paths,
  names or emails. The backend has to accept the `git` store first, so for
  now the rows are written to the events file, and a `--ship` run may have
  them refused.
- Codex rollouts mark a compaction but not whether it was manual or auto, so
  Codex gets no per-compaction rows.

## v0.1.37

Claude Code plugin users: update to plugin 0.3.0 with
`claude plugin update ascenda@ascenda-one`, then restart Claude Code.
`setup` installs have nothing to re-run.

### Plugin hooks start without npm

- **Hooks run from a copy on your machine.** Plugin 0.3.0 runs every hook and
  the MCP server from `~/.ascenda/plugin`, so a hook starts in under a tenth
  of a second. Each one used to ask npm for the latest release first. That
  cost half a second online. On a network that hangs it outlasted the 5
  seconds Claude Code allows a hook, and the event was lost.
- Once a day the copy updates itself in the background. A new release reaches
  you within a day.
- Your first session after updating still goes through `npx`, while the copy
  downloads.
- `ASCENDA_DISABLE_UPDATE_CHECK=true` keeps the copy you have.

### Hooks registered by hand

- **The example runs what `setup` installs.**
  [`examples/settings.local.json`](./ascenda-claude-code-hooks/examples/settings.local.json)
  names the hook launcher in `~/.ascenda/bin`, so run `setup` first. Hooks
  copied from the old example call `npx` and have the same problem as the old
  plugin. Swap them for the new ones.
- `setup`, `status` and `uninstall` recognise these entries in the files they
  manage: your user settings and a project's `settings.local.json`. They
  couldn't see the `npx` ones. A shared `.claude/settings.json` isn't one of
  those files, so keep an eye on that one yourself.

## v0.1.36

Re-run `setup` for each agent after upgrading. It adds the new Claude Code
permission hooks and Codex `SessionEnd`.

### Hooks return before the network does

- **A hook queues its events and gets out of the way.** Every collector now
  writes to its outbox, starts a background sender and returns, so your agent
  waits for Node to start, not for a round trip. On a network that hangs, a
  hook returns in a fraction of a second. Until now it held the agent for its
  whole timeout.
- `doctor` says which delivery mode is in use. `ASCENDA_HOOK_DELIVERY=inline`
  sends before returning, as before, and a hosted Claude Code session always
  does.

### Setup that leaves other tools alone

- **Your other hooks stay put.** When another tool has added its own command
  to a hook group Ascenda wrote, `setup` and `uninstall` take out Ascenda's
  entry and keep the rest. They used to remove the whole group.
- **Moved config folders work.** With `CLAUDE_CONFIG_DIR` or `CODEX_HOME` set,
  `setup`, `status` and `uninstall` use that folder, and the history importer
  reads from it. `CLAUDE_CONFIG_DIR` can list several folders, comma-separated.
- Settings files are written atomically. A symlinked `settings.json` stays a
  symlink, and `.ascenda-backup` keeps the file as it was before your first
  install.

### Codex

- **`status` and `doctor` name hooks Codex hasn't approved.** Codex skips an
  unapproved hook without a word, and a changed command needs approving again.
  Each one is listed, with the fix.
- `SessionEnd` is registered with a 3 second timeout, the most Codex allows
  for it.
- An older `setup` won't replace a newer hook runner.

### Commits and pull requests from every agent

- **Codex, Gemini CLI and Cursor report git work too.** Commits, pushes,
  reverts and pull requests opened now come from all three, as they already
  did from Claude Code. Only a call that succeeded counts. Windsurf doesn't
  say whether a command worked, so it reports none.
- `git -C <dir> commit`, `git -c key=value` and `--no-pager` are recognised.
  So is a pull request opened through an MCP tool.
- Codex's `exec_command` and `shell_command` count as shell calls, and the
  `functions.` prefix Codex Desktop adds is understood.
- Claude Code `NotebookEdit` counts as an edit. Lines changed come from the
  edit's own patch when Claude Code sends one, so the live count and the
  imported count agree.

### Prompts are things you typed

- A `!` shell command in Claude Code isn't a prompt, live or imported.
- Neither is a background task's report, which Claude Code hands back to the
  session as if it were one.
- Imported sessions driven by the Agent SDK keep those lines out of the
  typed-prompt count.

### History import counts each thing once

- **Claude Code tokens count once per API response.** Claude Code writes one
  line per content block and repeats the response's usage on every one, so
  token totals came out at about twice the real figure, or more. Resumed and
  copied sessions don't count their parent's work again, tool calls included,
  and a copied subagent's minutes stay with the session that ran it.
- **Codex threads fold properly.** A fork keeps its own id and skips the
  history it replays from its parent. A subagent thread joins the session that
  started it. A long thread split over several files is one session.
  Compressed `.jsonl.zst` rollouts are read.
- **Cursor and VS Code.** A Cursor session starts at its first message, and
  tokens Cursor didn't record are marked as not collected. VS Code chats with
  no folder open are read, and so are Code - Insiders and VSCodium.
- Claude Code cache writes and advisor-model tokens are counted. Older flat
  `agent-*.jsonl` subagent files join their parent session.

### More in `agent-event/v0`

Every addition is optional. Nothing is renamed or removed.

- **Match a session to its pull request.** `repoKey` and `branchKey` are on
  events from every agent, and the GitHub collector now sends
  `pull_request.closed` and `pull_request.merged` with the pull request's
  times. `docs/TEAM_COLLECTION.md` shows the join.
- **The keys are unsalted.** Anyone holding your events can check a guess at a
  repository or branch name. They're set only for github.com, never on a
  default branch, and `setup --no-repo-keys` or `ASCENDA_REPO_KEYS=off` turns
  them off.
- **Permission prompts.** Claude Code reports `permission.requested`, and
  `permission.denied` in auto mode. No hook reports your answer, so there's no
  event for it.
- Also new: `vcsAction`, `promptId`, `model` on `session.started`,
  `permissionMode`, and a `reason` on `agent.waiting`.
- `examples/otlp-forwarder` sends the local event log to an OpenTelemetry
  collector. The package README maps each field to its OpenTelemetry name.

## v0.1.35

### Your agents' events, on your own machine

- **An install without pairing keeps a log.** Set up with `--no-pair`, or
  with a pairing that didn't finish, every agent now writes each event to
  `~/.ascenda/events.jsonl`. It's the same metadata a paired install would
  send, and nothing leaves the machine. Until now Codex, Cursor, Gemini CLI
  and Windsurf kept nothing locally, and Claude Code did only if you'd
  exported `ASCENDA_EVENT_LOG_FILE`.
- **You choose where it goes.** `setup --event-log` keeps the file on a
  paired install too, `setup --event-log <path>` moves it, and
  `setup --event-log off` stops it. The setting covers every agent on the
  machine, the VS Code extension included, and a re-pair keeps it.
  `ASCENDA_EVENT_LOG_FILE` still wins for one shell, and takes `off` as well.
- **`setup`, `status` and `doctor` show the file.** Each names the path and
  why the log is on.
- The file rotates at 5 MB, keeps one older copy, and only your user can
  read it.

### An open event format: `@ascenda-one/agent-events`

- **Every line of the log carries an `event`.** It says which agent, what
  happened, which tool and how it ended, in a small format called
  `agent-event/v0`. It holds nothing the collectors didn't already record.
- **The format has its own package.** `@ascenda-one/agent-events` is new on
  npm: a JSON Schema, TypeScript types and a reader for the log. No
  dependencies, no account.
- **It's experimental.** Fields and kinds can be added in any release.
  Anything renamed or removed is listed in the notes for the release that
  changes it. The package README has the full policy.
- `examples/local-event-reader` in the repo reads the file with plain Node.
  It sums up each session, or follows the log live with `--follow`.

### Licences

- Every package on npm now ships its licence and a NOTICE naming Ascenda One
  Pty Ltd. `agent-mcp`, `github-collector` and `history-import` went out
  without a LICENSE file before.

## v0.1.34

### Claude Code hooks work on a fresh account

- **Hooks load in every project.** `setup` registers them in
  `~/.claude/settings.json` by default. Run from your home folder, it used to
  write a file Claude Code reads only when started in the home folder. Re-run
  `setup` and it moves an existing install for you. `--scope project` still
  works.
- **Hooks find Node on their own.** Each hook now runs a small launcher that
  finds Node 20 or newer, so they keep working when Claude Code opens from the
  Dock or an IDE, and after nvm or fnm removes the version that ran `setup`.
- **`status` and `doctor` say whether anything is running.** Both name the
  Node your hooks will use and the last hook Claude Code ran. `doctor` also
  checks who is listening for the live signal and pings the Waterline screen
  saver to prove a signal arrives.
- **The screen saver catches up when it starts.** Signals sent while nothing
  was listening are kept for half an hour, so an agent waiting on you before
  the saver started still shows as waiting. Closing Claude Code mid-turn now
  ends that session's water straight away.
- **An install without pairing says it's ready.** `setup --no-pair` tells you
  the screen saver works now and that pairing is optional. In a terminal,
  `setup`, `status` and `doctor` mark each line and use colour.

### Codex, Cursor, Gemini and Windsurf hooks work on a fresh account too

- **The same install rules.** `setup` registers hooks for every project by
  default and moves an older project install. Each hook runs through the
  launcher that finds Node. Windsurf run from your home folder used to write a
  file it never reads.
- **Each adapter has `doctor`.** It names the Node, where the hooks are
  registered and the last hook the agent ran, then checks the live signal.
- **Quitting Cursor or Gemini CLI mid-turn ends that session's water.**

## v0.1.33

### Claude Code's subagents are counted

- **Each subagent sends a start and a stop.** Claude Code's `SubagentStart` and
  `SubagentStop` hooks are registered, and each sends Claude Code's id for the
  subagent under the session that spawned it. That's how Ascenda can tell how
  many agents you had running at once. A session that fans out to eight
  subagents used to count as one.
- **Its name stays on your machine.** A subagent you defined is sent as
  `custom`, and one from a plugin as `plugin`. Built-in agents like `Explore`
  and `Plan` are sent by name. What a subagent was asked and what it said back
  are never read.
- Tool calls made inside a subagent carry its id too.
- `setup` and `pair` list subagents among what's sent. Re-run `setup` to pick
  up the two new hooks, or update the plugin. `status` now counts thirteen.

### Your connection renews before it lapses

- **Tokens renew while they still work.** A paired install used to stop
  sending 30 days after its last renewal, and only `pair` brought it back.
  Now it renews once fewer than 21 days are left. Installs paired before this
  release renew too, as long as their token is still live.
- **If yours has already lapsed, pair again.** Claude Code's `pair` does it.
- **`setup` pairs again for Codex, Cursor, Gemini CLI and Windsurf.** It
  checks the saved token with the server before keeping it. If it's been
  revoked or is past its 30 days, you get a pairing code, and the new pairing
  keeps your installation id. Before this, setup kept the dead token and said
  all was well.
- Offline, setup keeps the token it has. If the last send was refused, it says
  so and asks you to run setup again once you're back online.

### Flow can tell an agent working from one waiting on you, or one that stopped

- **The hooks now tell the Flow app on your Mac when an agent is waiting on
  you.** In Claude Code that's a permission prompt, an `AskUserQuestion` or
  an MCP form. In Codex it's an approval. In Gemini CLI it's a tool
  confirmation. Until now a parked approval looked like work for up to three
  minutes.
- **Background work keeps a session open.** When Claude Code stops a turn
  with shells or subagents still running, the hook tells the app how many.
  The waterline doesn't drain and the settle bell won't ring "All quiet"
  while they run. After an hour with no word from that session, the app stops
  trusting the count and treats it as gone quiet.
- **Claude Code's `StopFailure` hook is registered.** It fires when an API
  error, like a usage limit or an expired login, ends a turn. The app hears
  that the work has stopped, and whether it hit a usage limit, so the
  waterline drains straight away.
- **A usage limit says when it lifts, if Claude Code will carry on by
  itself.** With `autoContinueAtUsageLimit` on, the hook reads the reset
  time from Claude Code's message and hands the app the time alone. Away
  mode keeps your Mac awake until the reset, so the agent can pick up where
  it stopped. Weekly limits don't count. Anything more than six hours off is
  left out.
- **Pressing Esc gets the same treatment, once Claude Code shows its idle
  prompt.** Esc runs no hook, so until now the app waited three minutes
  before deciding a session had gone quiet.
- **Gemini CLI registers one more hook, `Notification`**, for tool
  confirmations.
- Cursor and Windsurf have no hook for waits, so nothing changes there.
- Nothing new is sent to Ascenda. These signals stay on your machine, on the
  same local socket the gauges already read, and carry no words: not the
  question, not the command, not your answer.

### Upgrading picks up the new hooks, and Flow says when you haven't

- **Run `setup` again to upgrade.** Use the scope you installed with. It keeps
  your pairing, adds the hooks this version registers and prints what changed:
  `upgraded: added StopFailure, Notification; hook set 1 → 2`. A run with
  nothing to add says `already current`.
- **Flow names the command when your hooks are older.** Each hook now tells
  the app which set of hooks it was registered with, and whether it came from
  the plugin. When Claude Code or Gemini CLI signals come from
  an older set, **Connections → Ingest telemetry** shows one line with the
  exact command. Dismiss it and it stays gone until a later release adds hooks
  again.
- **`status` prints the hook set**, and the upgrade command when it's behind.
- `setup` warns when the other scope already registers the same hooks. Both
  fire, so every event runs twice.
- Plugin installs upgrade with `claude plugin update ascenda@ascenda-one`. The
  plugin is now 0.2.1, so the update reaches you.

### Counted unless you object

- **`status` shows what your organisation counts unless you object.** An
  organisation can record that it counts some of its own study on a basis it
  has documented, like legitimate interests or a collective agreement, rather than
  asking each of you to switch it on. For each of those, `status` names the
  organisation's basis and its document, who recorded it, and that Ascenda
  processes it for them. Then it tells you whether you've objected, and the
  one command that changes it.
- **`object <purpose>`** stops you being counted for that purpose from the
  next report. No reason asked. `object <purpose> --undo` counts you again.
  The purposes are `telemetry`, `import` and `work-patterns`, and only those
  three can ever be counted this way. Reports already issued stay as they are.
- **Yours alone.** Nothing tells your organisation who objected, and `status`
  shows nothing about anyone else. Like `join`, `object` needs a real
  terminal, so an agent can't run it for you.
- With an organisation that counts nothing this way, or a server that
  doesn't support it yet, `status` looks exactly as it did.

### The agent can read what the Reveal showed you

- **A third skill in the Claude Code plugin, `ascenda-reveal-read`.** Once
  per session it reads, from the Flow app on your own Mac, the read the app
  showed you when you imported your history: which days ran heavy, how the
  weeks went, the hour band your work leans to, one crossing of two facts,
  and the receipt. It holds that and says nothing unless you ask, or a piece
  of work has to be placed in the day.
- **Counts and dates only.** Your projects reach it as opaque digests, and
  the bird you kept never does.
- Needs the Flow app with `get_reveal` on its local server (Flow 0.1.16 or
  later) and an agent paired with the *Demand & workload* scope. Without
  either, the skill is silent.

### See your organisation's changes in `status`

- **`status` lists the changes your organisation has published to you.** Each
  one shows its title, the organisation's own summary, the direction it
  expects, the scoring window, and the result once it's scored. A withdrawn
  change says it's withdrawn and keeps its result. A status the tool doesn't
  recognise reads "Status not recognised."
- **Nothing to list says why.** "None published to you" means the list came
  back empty. If the server turned the request down, `status` says it couldn't
  check and how to pair again. If the list couldn't be fetched, it gives the
  reason and you can run `status` again. An install that holds no token asks
  for nothing and says that. `status` can't yet tell "not in any
  organisation" from "nothing published".
- **Only `status` shows it.** The hooks never fetch the list, and none of it is
  passed to your agent.

### Join an organisation's study, from the command line

- **`join <code>`**, beside `setup`, `status`, `uninstall` and `pair` — every
  CLI agent adapter has it. Joining puts you in Report mode for 30 days; a
  fuller Study mode still needs the Ascenda app, and the command says so.
- **One question, nothing preselected.** You are shown the organisation, the
  study, its window, and every grant Report mode carries, before you are
  asked anything. "Not now" is the default. Enter, Ctrl-D, or running it from
  a script all land there, and you are never joined.
- **No flag answers the question for you.** The command also refuses to run
  without a real terminal, because only you should be able to join yourself
  to a study.
- Saying yes prints a short code you confirm in the app, the same way `pair`
  does today, then shows what was granted. Each grant can be turned off on
  its own, in the app's consent settings, and the organisation only ever
  sees group counts, never who joined.

### The GitHub collector records only the person who paired it

- **Set `ASCENDA_FORGE_LOGIN` to your own GitHub login, typed once.** The
  example workflow and the README used `${{ github.actor }}`, which is
  whoever triggered the run. A colleague's pull request or review then
  matched and was recorded under your installation, and a review request
  never matched you, because its actor is the person asking.
- **If you copied the old example, change that line.** Store your login as a
  repository secret, say `ASCENDA_FORGE_LOGIN_OCTOCAT`, and read it from
  there. The collector can't tell a typed login from the actor, so the fix
  is in your workflow file.
- **One step per person.** The installation secrets belong to one person, so
  a repository several people have paired in needs a step each, or a matrix
  over their suffixes. The README shows both.

## v0.1.28

### Install the CLI hooks without an account

- **`setup --no-pair`.** Every CLI agent's `setup` stopped at a pairing code
  you confirm in the Ascenda app, so the hooks could not be installed at all
  without an account. With the flag they install and register as usual, and
  emit only the local live signal — the message a listener on this machine
  reads to know an agent is working right now. Nothing is sent anywhere,
  which was already what an unpaired hook did.
- **A pairing that cannot finish now installs the local half anyway**, and
  says so. Before, you got nothing at all. An unreachable host, an unconfirmed
  code and an expired session all land in the same place.
- **Your installation id is recorded either way**, so pairing later attaches
  the hooks you already installed rather than minting a second id beside
  them. Pair whenever you like by running `setup` again.
- On such an install the hooks stop reporting the absent pairing as a fault:
  no journal entry per event, and `status` says `installed, not paired —
  local features active, telemetry inactive`. A token that is revoked or
  deleted after pairing is still reported, loudly, as before.
- **Claude Code is in this too.** Its adapter takes the same flag, records the
  same installation id and reads the same way in `status` and `doctor`, which
  now name the mode: `installed, not paired`.
- **The session prompts keep working unpaired.** The lines these hooks add to a
  Claude Code session are written on your machine, so they never needed an
  account either. Same for the live signal.
- **`status` stops calling a good install broken when you ask about the wrong
  scope.** Hooks in `~/.claude/settings.json` apply to every project, so a
  check run in a project now finds them and says where they are.
- **`uninstall` leaves your other agents alone.** It used to delete the whole
  credentials file, taking any other agent's pairing with it. It clears its own
  entry now, and on an unpaired install it tells you there is no token to
  revoke.

### Every event names the collector that sent it

- **Events carry `collectorVersion`**, the release of the collector that sent
  them. A collector older than an event type sends nothing for it, and this is
  how a zero from an old build can be told apart from a real one. A build from
  a checkout says `unreleased`.
- **`status` prints it first**, for Claude Code and the other CLI agents alike.

### Cloud sessions are told apart from local ones

- **Claude Code events say where the agent ran**: `runtime` is `local` on your
  machine and `cloud` in a hosted session such as Claude Code on the web. A
  cloud session's transcript never reaches your machine, so a history import
  can't see it and the hooks are its only record. The setup screen says so.
- **In a cloud session the hooks never rotate their token.** Each session
  starts from the token you put in that environment's settings, and a rotation
  would revoke that copy for every later session. A rejected token there is
  recorded as a failed send. Pair again and replace the token.

### Claude Code sessions end

- **The Claude Code hooks send a session end** when Claude Code exits, the
  same `session_ended` event Cursor, Gemini and the editor extensions send.
  Until now a Claude Code session only ever started.
- It carries Claude Code's own reason, one word: `clear`, `resume`, `logout`,
  `prompt_input_exit` or `other`. A word it doesn't recognise goes out as
  `unknown`. The setup screen says so.
- **Exiting never waits on the network.** The end goes into the outbox, and
  the next hook to send delivers it: another open session's next tool call, or
  your next `SessionStart`. It keeps the time it was written.
- **Run `setup` again to pick it up.** It registers ten hooks now, and
  `status` counts `10/10`. The plugin registers the same ten.

## v0.1.27

### A leftover socket file can't swallow live signals

- **The hooks skip a dead socket.** Every hook sends a small live signal
  to a local socket so a desktop listener knows an agent is working right
  now. It went to the first socket file it found, and a file stays behind
  when its listener is force-quit, crashes or is removed without cleaning
  up. From then on every signal went into that dead file, a listener
  further down the list heard nothing, and nothing said so.
- **Now a refused connection moves on.** The hooks try each socket file in
  the same order as before and send to the first one that answers. One
  listener gets each signal, never several.
- **Your agent turn still doesn't wait.** The whole attempt, however many
  files it tries, still gives up after 50 ms and never raises an error.
- **`ASCENDA_LIVE_BUS_SOCKET` is unchanged.** Set it and that path is the
  only one tried.
- **Nothing gets deleted.** The hooks leave a stale socket file where it
  is. Cleaning it up is the listener's job.

## v0.1.26

### When the agent stops and waits for you, that now counts

- **Being interrupted is recorded as its own thing.** Claude Code fires a
  notification when it stops and waits for you: asking permission to run
  something, or simply waiting for input. Codex does the same at its approval
  gate. Neither was recorded before: both hooks were unregistered, so the
  number of times an agent stopped and waited on you was always zero, and zero
  looked exactly like never being interrupted.
- **Nothing about what was asked leaves your machine.** The event carries one
  field, `interruptionKind`, which is `permission_request`, `idle_prompt` or
  `other`, and nothing else. Not the notification's wording, not the command awaiting
  approval, not the path it touches, not your answer. A test in each adapter
  fails the build if a future change adds any of them.
- **It rides the telemetry permission you already gave.** No new consent to
  grant, because producing it needs nothing that the tool-call and file events
  covered by that permission didn't already need: a hook fires when the agent
  reaches a gate, and no content is read to send it.
- **`other` is a real answer, not a leftover.** These notifications get reworded
  between releases, and a wording we don't recognise is reported as `other`
  rather than guessed at. If that share climbs, the labels need updating. It
  is meant to be visible.
- **Codex users merging hooks by hand:** `examples/hooks.json` gains a
  `PermissionRequest` entry. `setup` writes it for you; a hand-merged file needs
  the line added.
- **What this is not.** A count of interruptions, and nothing built on top of
  it. There is no score, no streak, and nothing that fires when a number moves.

### A resumed session's minutes are its own

- **Active time stops at the session boundary.** Resuming or forking a Claude
  Code session writes a transcript that opens with a copy of everything it
  inherited. Those copied lines were counted twice: once in the session they
  were typed in, once in every session resumed from it. v0.1.25 fixed the
  prompt counts and left the minutes alone. They're fixed now.
- **Your session totals drop. Your week doesn't.** On one 983-session store the
  per-session active minutes summed to 70,212 and now sum to 53,600, while the
  union of the same intervals moved by a single minute. Hands-on falls
  furthest, 12,238 minutes to 8,006. Every minute of work is still in there,
  counted once, where it happened.
- **A session starts when you started it.** `startedAt` was the oldest
  timestamp anywhere in the file, which on a resume is whenever the first
  ancestor began. 127 of 978 sessions on that store now show a later start, 13
  of them by more than an hour.
- **Counts of agents running at once get honest.** Exact-duplicate spans were
  30% of every active span in the store and are now 3.5%. A duplicated span
  reads as a second agent, so any concurrency figure was partly reading copies.
- **`minutesBasis: "owned_lines"` on the handoff says which minutes you're
  reading.** `"every_line"`, and a missing stamp, mean the old figures. Gate on
  it before you compare two handoffs. The schema number stays where it is.
- **Resume a session, type nothing, and there's no session to report.** The
  file holds the copy and that's all, so the import counts it in
  `sessionsWithOnlyInheritedLines` and moves on.
- **Both importers agree.** The desktop app reads by the same rule.

### The runs you cut short are the ones you cut short

- **A resume no longer reports its ancestors' interruptions.** Pressing Escape
  writes a marker into the transcript, and a resumed session copies that marker
  along with the rest of the history it inherited — so the same interruption
  was reported again by every session resumed from it. Only the session you
  pressed Escape in counts it now.
- **Expect a lower count, on the same store.** 191 counted runs became 151 on
  one store of 990 transcripts: a fifth of them were replays. 26 sessions
  changed and 19 now report none at all. Nothing real was dropped: every
  marker is still counted somewhere, and the per-day figures move with the
  totals.
- **The rule is the one the minutes already use.** Same ownership, asked of a
  third thing, so a session's cut-short count and its minutes now answer the
  same question about the same lines. A cut whose own session has been purged
  still counts, in the first transcript that holds it.

### Minutes a second file also claimed

- **Some copies rewrite the session id, and both files claimed the line.** The
  rule that stopped a resumed session counting its ancestors' minutes trusts
  the id each line carries. Most copies keep it; some rewrite it to the
  copying file's own name while keeping everything else, down to the original
  timestamp — so both files said the line was theirs and both counted it. It
  isn't a version quirk: the transcripts carrying it span fourteen Claude Code
  releases.
- **Another 3.9% comes off your session totals, and your week still doesn't
  move.** On one store of 991 transcripts, 3.7% of the lines claiming their own
  file were claimed by two. Summed active minutes fall 53,945 to 51,865 and
  hands-on 8,052 to 7,599, while the union of the same intervals holds to a
  minute, 25,248 to 25,247, which is what says a line was dropped and not a
  minute of work. 42 sessions change and 34 now start later.
- **The minutes land on the session that did the work.** The file that wrote a
  line is the one still holding a line nobody else claims — its own history has
  started there. Where that file has been purged, the first in walk order keeps
  it, as with any orphan. Picking by walk order alone would have moved a third
  of these lines onto the copy instead.
- **A prompt and the minute it happened in now agree about whose they are.**
  The prompt count never double-counted these, but it could put the prompt in
  one session and its instant in another.
- **Imports take a little longer.** The pre-read now reads every line's id
  rather than only the lines a prompt could hide in, and the files holding a
  contested id are read once more — 76 of 991 on that store. Measured end to
  end: 24s to 30s.
### Days you worked show up even when you typed nothing that session

- **A session with no prompt of its own still gets its day breakdown.** Sessions
  opened from a chip have no typed prompt, and neither does a resume whose
  prompts all belong to an ancestor, which v0.1.25 made common by counting
  each typed prompt once. The per-day
  slices stopped at the prompt list, so those sessions came back with no days
  at all. Their session totals were right the whole time. Only the placement
  went missing, which is why nothing looked wrong.
- **What comes back.** On one 987-session store, 103 sessions had no prompt of
  their own and every one of them reported an empty breakdown. Day-placed
  active minutes go from 50,173 to 51,662, and five cut-short runs land on the
  day they happened.
- **Codex imports gain the same days.** Both extractors that measure active
  time were affected. A store whose only timestamps are its prompts, Cursor
  and VS Code, behaves as before.
- **Anything summing the day breakdown will read higher.** The session figures
  don't move, so a total built from `days[]` gets closer to the one built from
  sessions.

## v0.1.25

### Each prompt counts once, and a chip's prompt isn't one

- **A resumed session's history counts in the session it came from.** Resuming
  or forking a Claude Code session writes a new transcript that copies the
  history it inherited. The import counted every copied prompt again, once per
  resume, so a long-running piece of work could show several times the
  prompts you typed. Each typed line now counts in one session: the one it was
  typed in, or the first transcript read where that one's gone.
- **Sessions opened from a chip start on a prompt nobody typed.** Clicking a
  suggested-task chip opens a session whose first line is the chip's prompt.
  The import used to count it as yours. It's now counted per session as
  `dispatchedPromptLines`, next to `syntheticPromptLines`. The agent still
  runs on that line, so stopping its first turn early is still counted.
- **Expect lower prompt counts after your next import.** Days you resumed a lot
  of sessions drop the most. After-hours prompts, quick re-prompts and the
  per-day prompt counts follow. Minutes don't move. A resumed session still
  carries its inherited active and hands-on minutes.
- **`promptBasis: "typed_once"` on the handoff says which count you're
  reading.** `"typed"` is the previous rule. The schema number doesn't move,
  and your existing handoffs still read.
- **The import reads your transcripts twice now.** The first pass keeps only
  line ids and hashes of chip prompts, never text, and nothing is kept after
  the run. A chip offered by a session the store has since cleaned up can't be
  matched, so that session's opener still counts as typed.
- **Both importers agree.** The desktop app counts by the same rules.

## v0.1.24

### Failed tool calls get recorded

- **`setup` now registers `PostToolUseFailure`.** Claude Code reports a
  failed tool call on that hook, never on `PostToolUse`. `setup` left it out,
  so failed commands, failed edits and failed test runs were never sent,
  although the collector knew how to map them.
- **Re-run `setup` to pick it up.** Existing installs keep their old hook list
  until you do. `status` now counts 8 hooks, so an install from before this
  release shows `7/8 registered`.

### Queued events now get delivered

- **The outbox sends what it holds.** When a send can't reach the ingest
  endpoint, the collector keeps the event on disk and offers it again on a
  later hook. That replay used to be switched off, so a queue only grew, hit
  its cap and aged out. `doctor` would then report thousands of events
  "discarded" for anyone who'd been offline for a while.
- **A replay is free, which is what makes this safe.** Every event carries a
  client-minted `idempotencyKey`. The ingest endpoint matches a replay on that
  key, answers `duplicate` and writes nothing. We confirmed that against the
  deployed endpoint before changing the default.
- **The switch changed sides.** Set `ASCENDA_OUTBOX_DRAIN=0` (or
  `false`/`no`/`off`) to hold the queue. Unset now means send.
- **What you'll see:** a backlog drains 100 events per hook invocation, oldest
  first, and `doctor` shows the depth falling. Events the server already holds
  come back as duplicates and get deleted.

### `status` stops saying nothing is installed

- **It checks one scope, and the default is `project`.** On a machine set up
  with `--scope user` it reported a flat `0/7 registered`, which reads as a
  failed install. It now looks in the other scope too, and names the file
  where your hooks actually are.
- **`doctor` and `pair` are in `--help`.** Both always worked. Neither was
  listed. `pair` prints a code and waits for you to paste it into the app, so
  piping its output somewhere buffered looks like a hang.

## v0.1.23

### The hooks mark the end of every agent turn

- **Each turn now ends with `ai_turn_completed`.** Claude Code's `Stop`,
  Codex's `Stop`, Cursor's `stop`, Windsurf's `post_cascade_response` and
  Gemini CLI's `AfterAgent` send it every time the agent hands back to you.
  Until now those hooks sent something only when a turn ran past 30 minutes.
- **It's where your turn starts.** The agent writes its closing message after
  its last tool call, so the last tool event isn't the moment it stopped. This
  one is. Paired with your next `ai_prompt_submitted`, it gives live telemetry
  the same hands-on boundary the history import uses.
- **Nothing about content travels.** The event carries the session, time, UTC
  offset and project hashes every event already has, plus the turn's duration
  bucket where the adapter measured one and the permission mode where the agent
  reports it. The agent's reply and the transcript path are never read.
- **`agent_loop_long` is unchanged.** A long turn still sends it, first.
- **Expect one more event per turn** in the local event log. It's classed as
  neutral workload.

### The history import counts the runs you cut short

- **Every Claude Code session now carries `interruptedRuns`.** It's the number
  of times you pressed Escape while the agent was still working: mid-reply,
  waiting on a tool, or before it had answered at all. Each day slice carries
  its share, placed on the day you pressed it, the way prompts are.
- **A keypress after the agent finished doesn't count.** Nothing was running,
  so nothing was cut. The marker Claude Code writes when the app closes on a
  running turn doesn't count either. You didn't do that.
- **It's a count.** Not a rate, and not placed any finer than the day.
- **`interruptedRunsCounted: true` on the handoff says it was counted.** With
  the label, `0` means you cut nothing short. Without it, the file wasn't
  counted: every handoff written before this release, and every store other
  than Claude Code. Your existing handoffs still read fine. The schema number
  doesn't move, because the label is additive.
- **The desktop app counts by the same rule.** Until its importer ships the
  same field, a handoff it writes won't carry the label, and the app reads that
  as not counted.

### Prompt counts count what you typed

- **A Claude Code session's `promptCount` is the prompts you typed.** Claude
  Code writes some `user` lines itself: background task notifications, messages
  from another session, its own bookkeeping, slash commands and their output,
  and the marker it leaves when you press Escape. The import used to count
  those as prompts. It skips them now.
- **Expect lower prompt counts after your next import.** Sessions that ran
  background tasks or lots of slash commands drop the most. After-hours prompts
  and quick re-prompts move with them.
- **Hands-on time can move too.** A skipped line isn't you and isn't the agent,
  so it doesn't start or end a hands-on span.
- **Every session carries `syntheticPromptLines`**, the number of lines it
  skipped, so you can see the difference session by session.
- **`promptBasis: "typed"` on the handoff says which count you're reading.** A
  handoff without it counted every line. Your existing handoffs still read
  fine, and the schema number doesn't move.
- **Both importers agree.** The desktop app already skips these lines, so a
  week imported by either shows the same prompts.

## v0.1.22

### Hands-on time now runs from the agent's last output to your next prompt

- **What "hands-on" measures changed, and the number will move.** The history
  import splits your active time into hands-on and agent-working. Hands-on used
  to be the single stretch ending at your prompt, whatever line started it — and
  on Claude Code that line was usually the runtime's own bookkeeping (the queue
  entry as your prompt was dequeued, a hook running), written milliseconds
  before the prompt itself. So hands-on was counting the runtime's write
  latency once per prompt, not the time you spent reading and typing. It now
  runs from the agent's last output — its reply, a tool result, the stop-hook
  line that closes a turn — to the prompt that follows. Expect a larger figure
  after your next import; the old one was not smaller because you were less
  present.
- **The five-minute rule is unchanged.** A stretch longer than five minutes
  between the agent's last line and your prompt still counts as stepping away,
  and a prompt still vouches only for the stretch it closes.
- **Every handoff says which rule cut it.** `handsOnBoundary` on the file reads
  `human_turn` for Claude Code and `nearest_line` for Codex, whose transcript
  bookkeeping has not been classified yet, so its figure means what it always
  meant. A handoff without the field was cut by the old rule. The schema
  number does not move: the shape is the same, the label is additive, and the
  desktop app reads the file it already knows.
- **The desktop app's own importer has not made this change yet.** Until it
  does, a handoff it writes and one this CLI writes will disagree on hands-on
  for the same week, and the label is how a reader tells them apart.

### Your longest unbroken stretch

- **The history import records how long your best single run of work was.**
  Every project on the handoff now carries it, along with the day it started.
  The desktop app has been asking you to run the import again to pick it up;
  that ask goes away.
- **It's measured once, before anything cuts it up.** A stretch worked from
  23:40 to 00:30 is fifty minutes. The per-day figures split it at midnight
  into twenty and thirty, and no arithmetic over those gets you back to fifty,
  so the figure is taken over your whole timeline before the split happens.
  Two agents working the same hour count as one hour, the same way the rest of
  your elapsed time does.
- **It doesn't add up with anything.** Every other figure in the import is a
  total; this one is a maximum. You can't sum it across projects, and a card
  showing your last thirty days can't derive its own longest run from it. The
  start date is there so a surface can at least tell whether the stretch falls
  inside the window it's drawing.
- **Nothing to install.** Run the import again and the app has it. Handoffs
  already on disk still read fine. They just don't carry the stretch, and the
  app says so. It won't guess a number from the day figures.

### Codex, Cursor, Windsurf and Gemini now drive the desktop app's live features

- **Step Away no longer lets the Mac sleep mid-run.** The Ascenda Flow macOS
  app learns that an agent is working *right now* over a local channel, and
  only the Claude Code hooks and the editor extensions were speaking on it.
  If you drive Codex, Cursor, Windsurf or Gemini CLI through their hooks,
  four things looked switched on and did nothing: the live gauges stayed
  flat, arming Step Away read the machine as idle and released the
  keep-awake, the settle bell never rang, and the Waterline screen saver fell
  back to ambient. All four work now.
- **Each agent counts as itself.** The three report under their own names, so
  running two agents side by side reads as two streams rather than one: the
  concurrency gauge was the thing that would have quietly under-counted.
- **Windsurf has no compaction beat, and won't get one.** Cascade ships no
  compaction hook, so the gauge's compaction ripple never fires there. Every
  other beat does.
- **Cursor, if you run both the extension and the hooks.** They're separate
  installs and neither can see the other, so the same work reaches the gauges
  twice and the concurrency reading sits higher than the number of agents you
  are actually running. The hooks were included anyway, because anyone using
  them without the extension had nothing at all. One of the two is enough.
- **Nothing new leaves your machine.** This channel is a socket on your own
  Mac; nothing is sent anywhere and nothing is stored. What your collectors
  report to Ascenda is unchanged, as is the consent that governs it. If you
  don't run the desktop app there is nothing listening, and your hooks behave
  exactly as they did before — that path is best-effort, given up on after a
  moment, and can't slow down or fail a turn.
- **Nothing to install or configure.** Update the hooks package you already
  use and it starts working.

## v0.1.21

### `ASCENDA_HOME` moves the rest of the tree

- **The history import follows it now.** v0.1.19 moved the tokens, the
  credentials and the send journal under `ASCENDA_HOME`. Three things stayed
  in your real home and have caught up: the handoffs the desktop app reads,
  the staging area, and the archive. Point the variable at a directory and
  everything Ascenda writes is in it.
- **The machine salt moved too, and that one is worth reading twice.** The
  salt is what makes your project and workspace hashes unguessable, and it
  lives in a file. Point `ASCENDA_HOME` somewhere new and there's no salt
  there yet, so a fresh one gets minted and every hash derived afterwards
  differs from the ones before. Deleting the file does the same thing. Want
  the old hashes? Copy `salt` across from `~/.ascenda` before your next run.
- **The stores being read don't move, by design.** `~/.claude`, `~/.codex`
  and the editor histories belong to those tools. An Ascenda variable that
  relocated them would find nobody's history at all, so it leaves them alone
  and a test pins that.
- **Nothing changes if you've never set it.** The default is still
  `~/.ascenda`, and every file sits where it did.

## v0.1.20

### Two agents on one machine: each keeps its own telemetry

- **An exported `ASCENDA_TOOL_INSTALLATION_ID` no longer captures a different
  agent.** The variable is per machine and a pairing is per tool, so an id
  exported for Claude Code was being used by Codex, Cursor, Gemini and Windsurf
  hooks too — their events arrived filed under Claude Code. An id qualified for
  one tool type is now ignored by the others, which fall through to their own
  pairing in `~/.ascenda/credentials.json`. An id that matches, or one with no
  type at all, behaves exactly as before.
- **What you may see once.** If you ran two agents this way, some of the second
  agent's history is recorded against the first. Nothing is lost. Nothing needs
  re-pairing, and new events land correctly from the next session.
- **Codex needs its hooks trusted, not only registered.** Codex records trust
  against each hook definition and skips the ones it has not been shown, so
  `status` can report every hook registered while none of them run. After
  `setup`, restart Codex and run `/hooks` to review and trust the Ascenda
  commands. Changing a hook definition can send it back for review.

## v0.1.19

### `ASCENDA_HOME` moves the whole tree, not half of it

- **One variable, one directory.** `ASCENDA_HOME` has always chosen where
  Ascenda keeps its files. Until now only some of them listened: your write
  tokens and credentials followed it, while the send journal and the
  turn-start files stayed behind in `~/.ascenda/state` in your real home. Set
  it and you got half a tree in each place. Both halves move together now.
- **Who this reaches.** Anyone pointing `ASCENDA_HOME` at a project directory,
  a sandbox, or a throwaway path in CI. If you've never set it, nothing about
  your layout changes: the default is still `~/.ascenda`.
- **`ASCENDA_STATE_DIR` still wins.** It names the state directory outright,
  so it keeps overriding `ASCENDA_HOME` for that one subtree. That precedence
  is now pinned by a test.
- **Worth a look if you have stray files.** A run that wrote state under the
  old split may have left files in `~/.ascenda/state` that belong under your
  `ASCENDA_HOME`. They're inert. Delete them once the new layout looks right.

### `pair` writes your pairing to a file, instead of asking for a shell export

- **No more `export ASCENDA_TOOL_INSTALLATION_ID=…`.** `pair` now writes the
  pairing to `~/.ascenda/credentials.json`, the same file `setup` writes, and
  says so. Restart Claude Code and events flow.
- **Why it was worth changing.** That variable is per machine, but a pairing is
  per tool — so the line the old output told you to add to `~/.zshrc` was also
  the line that made the next agent you paired inherit this one's identity. The
  credentials file has a key per tool and cannot do that. An export still wins
  where you set one, so nothing you already have breaks.
- **It also fixes a hook launched from the Dock**, which never sees a shell
  profile: `pair` alone used to leave those unconfigured until you ran `setup`.
- **`pair --tool-type <type>` now mints its own id** instead of reusing an
  exported one. Naming a different tool is pairing a second tool, not
  re-pairing this one. Re-running `pair` for the same tool still heals the
  identity you have; it will not fork your history in two.

### Codex sets itself up, and stops borrowing Claude Code's identity

- **One command now does all of it:**
  `npx @ascenda-one/codex-hooks setup --scope user`. It pairs Codex, installs
  the hook binary, and writes the hook entries into `~/.codex/hooks.json`.
  `status` and `uninstall` came with it, the same pair every other CLI agent
  has had.
- **There is no longer a shell profile line to add.** Codex reads its identity
  from `tools.codex` in `~/.ascenda/credentials.json`, written by `setup`.
- **Why that matters if you run more than one agent.** The old instructions
  told you to pair with `claude-code-hooks pair --tool-type cli_agent` and
  export `ASCENDA_TOOL_INSTALLATION_ID`. On a machine where Claude Code was
  already paired, that variable was already set — so the pairing reused the
  Claude Code identity, minted no Codex one, and filed every Codex event
  afterwards under Claude Code. Nothing was lost, but the split
  between the two agents was not there to read.
- **If you set Codex up the old way:** run the new `setup`, then remove the
  `ASCENDA_TOOL_INSTALLATION_ID` line from your shell profile if you added it
  for Codex. Disconnect the tool that appeared as `cli_agent` in the app first,
  so the pairing it displaced goes back to being Claude Code's.
- **Merging `examples/hooks.json` by hand still works** and is documented, for
  anyone who prefers it or needs the inline `config.toml` form. It registers
  the same seven events with the same timeout — there is a test that fails if
  the two ever disagree.

### History import: your time across two agents is counted once

- **A new file: `elapsed/cross-store.json`, beside your handoffs.** The
  importer now takes one union across both stores while it still has the
  underlying stretches in hand, and writes it here. Re-run
  `history-import import` to get it.
- **What it fixes.** Each store's handoff already removes the overlap between
  *its own* sessions. Nothing removed the overlap between the two. If you use
  both Claude Code and Codex, an hour with an agent running in each counted as
  two hours, and the only way to read "how long did I spend on this project"
  was to add the two figures together, which is exactly the addition that
  double-counts.
- **Why it's in a subdirectory.** The app treats every `.json` file sitting
  directly in the handoff directory as a store, so a file next to them would
  show up as a store called "cross-store": in this version, and in every
  version already installed. Inside `elapsed/` it's invisible to builds that
  don't know to look for it, and nothing you already have changes.
- **It's only used where it still describes what's on disk.** The file names
  the run that wrote it and the stores it covers, and the app reads it only
  when every handoff beside it is from that same run. Re-import one store on
  its own afterwards and the file is ignored, not left to speak quietly for a
  window it no longer describes. You get the old added-up reading back, still
  labelled as an addition.
- **Not written when there's nothing to union.** With one store handing over
  time, that store's own figures already are the answer, and a second copy of
  them would only be something to disagree with. Cursor and VS Code hand over
  no timeline at all, so they never take part.
- **And cleared away when it stops applying.** If a later import has no union
  to write, because you stopped using one of the two agents, say, it removes
  the one it finds instead of leaving an old file to be judged on its stamp.
  An import that writes no handoffs at all (the desktop app isn't installed,
  or no store was found) leaves it alone, because nothing it describes has
  changed.
- **A file it can't write costs you nothing else.** If the union can't be
  saved, the import says so and finishes. Your per-store handoffs, the
  extracted record and the closing summary all land as usual, and your figures
  fall back to being added across stores, labelled as ever as an addition.
- **Nothing else moved.** The per-store handoffs are unchanged, every existing
  key means what it meant, and the new file carries the same
  `activeTimeQuantities` map naming what each figure measures.

### History import: your figures say what they measure

- **The handoff records what each active-time figure counts.**
  `activeGapMinutes` (added last release) says *how* your minutes were cut. It
  has never said *what* was cut, and that's the part that decides whether two
  numbers can be compared at all. The handoff now carries an
  `activeTimeQuantities` map alongside it, keyed by the path you walk to reach
  a figure (`sessions[].handsOnMinutes`,
  `projects[].elapsed.days[].summedHandsOnMinutes`), naming the quantity each
  one reports.
- **The pair it exists for.** `projects[].handsOnMinutes` is your hands-on
  time added up across that project's sessions, and
  `projects[].elapsed.handsOnMinutes` is the same time with the overlap
  removed. Same spelling, one nesting level apart, and on the machine this was
  measured on they were 4.2x apart, because sessions run at the same time as
  each other. The first is agent-hours; only the second is where your week
  went. Both were already in the file and nothing in it told them apart.
- **Absent means no claim.** Cursor and VS Code handoffs carry no map, exactly
  as they carry no gap rule: those stores hand over no timeline, so there's no
  active figure for a label to name. A handoff written before this release has
  no map either, which reads the same way. Unstated, never "assume they are
  all the same thing".
- **The schema is otherwise unchanged.** Every existing key means what it
  meant, so a reader that doesn't know the new key ignores it. Re-run
  `history-import import` to get the map.

## v0.1.18

### History import: your figures say how they were cut

- **The handoff records its active-time gap rule.** Active minutes are
  gap-split — a pause longer than the threshold is you stepping away, not
  working — and this tool uses five minutes. Other surfaces you may see
  your time on do not all use the same rule, and deliberately so: a figure
  measuring how long a block of work ran wants to bridge a longer pause
  than a figure measuring how long you were personally typing. Neither is
  wrong, and until now neither said which it was. `activeGapMinutes` on the
  handoff answers that, so two figures cut differently are never quietly
  compared.
- **Why five, if you are wondering.** The hands-on half is the stretch
  immediately before one of your prompts, and that prompt is the whole
  evidence you were there. Five minutes reads as having read the output and
  typed. Thirty would also count leaving for half an hour, coming back, and
  typing — as half an hour at the keyboard.

## v0.1.17

### History import: where a week actually went

- **Per-project active time is unioned, not added.** Sessions overlap — two
  agents running in one repo from 14:00 to 16:00 are two hours of your week
  and four hours of session time — and adding them up reported the second as
  the first. Each project digest now carries an `elapsed` block with the
  same time unioned: hands-on and agent-supervising minutes, the same per
  local day, and the concurrency the sum was accidentally reporting (mean
  and peak). The summed figures stay exactly where they were and still mean
  what they meant: agent-hours worked, which is a real quantity and is not
  elapsed time.
- **The handoff is schema 5.** `elapsed` absent means the handoff predates
  the union, which a reader has to be able to tell from a project whose
  sessions never overlapped. Re-run `history-import import` to get it.
- **Concurrency is per day, so a week can state its own.** `elapsed.days`
  carries each day's summed minutes beside its unioned ones, and that day's
  peak. A figure computed over your whole history cannot be quoted on a
  seven-day card: one project here runs 1.7x mean and 6x peak over a week
  against 2.2x and 10x across the corpus. Add up whichever days your window
  covers and divide; take the greatest of their peaks.

### Claude Code hooks: your session reaches the wire

- **Live events now carry the session they came from.** The hook read its
  session id from `ASCENDA_SESSION_ID` and nowhere else — a variable nothing
  sets — while the payload's own `session_id` sat unread in the same
  function. Every Claude Code event therefore shipped without a session.
  Claude Code was the only adapter affected; Codex, Cursor, Windsurf and
  Gemini already passed theirs through.
- **Why it mattered.** Anything that measures your time has to group events
  before it can tell concurrent work from consecutive work. Without a
  session id there is nothing to group by, so overlapping stretches could
  not be reconciled and time spent was over-reported.
- **An empty `ASCENDA_SESSION_ID` now means "unset", not "no session".** It
  previously shipped an empty string, which grouped unrelated events under a
  value naming no session. A payload with no session leaves the field absent
  rather than substituting anything.

### History import: Codex rollouts

- **`history-import` reads Codex.** `~/.codex/sessions` (and
  `archived_sessions`) rollouts join Claude Code, Cursor and VS Code in
  `scan`, `import` and `archive`. Per session: prompts, per-turn model mix,
  issued tool calls, tool and runtime failures, cumulative token totals,
  peak context against the window the rollout itself records, compaction
  items, turns long enough to match the live hooks' `agent_loop_long`, and
  gap-split active minutes split into hands-on and agent-supervising.
- **Same identity as the live Codex hooks.** Rows ship as `cli_agent` with
  `host: "codex"`, so a historical Codex session and a live one are one
  population, and the local handoff gains a `codex.json` beside the others.
- **What it does not claim.** The rollout records no permission mode, so
  every agent-supervising minute on this store is reported under the
  `unknown` band rather than a guessed posture, and compaction is counted
  without a manual/auto split because the store does not say which.

## v0.1.16

First publish of three hook adapters: `@ascenda-one/cursor-hooks`,
`@ascenda-one/windsurf-hooks` and `@ascenda-one/gemini-hooks`. Each gains the
same `setup` command Claude Code and Codex already had, so hooks install
without a hand-edited environment.

### Delivery: nothing is dropped on the floor any more

- **Durable outbox.** A hook event the ingest endpoint refuses is kept in an
  owner-only, append-only outbox beside the send journal, bounded, and
  reported by `doctor`. Draining it on the next hook is behind
  `ASCENDA_OUTBOX_DRAIN` and is **off by default**; queued events are kept,
  not re-sent, until it is switched on.
- **Persisted IDE queue.** The VS Code / Cursor extension's undelivered
  telemetry backlog now lives on disk under the extension's global storage,
  so a reload, a crash, a failed final flush or a dispose that skipped
  `stop()` no longer loses it. Re-sending a restored backlog is behind the
  `ascenda.telemetry.drainPersistedQueue` setting, default `false`.
- **`idempotencyKey` on every payload,** minted when the payload is built.
  A `duplicate` answer is treated as delivered, which is what makes any
  replay — outbox, restored queue, or a plain retry — safe to attempt.
- **Handoffs land where the app reads them.** `history-import` writes its
  local handoff into `~/.ascenda/history-import` in your real home, a flat
  sibling of the CLI's own `staging/`, rather than inside the desktop app's
  old sandbox container. The app stopped running sandboxed, so the previous
  location produced handoffs nothing ever read.
- **Installation id from disk.** The Claude Code hooks fall back to the
  token store on disk when `ASCENDA_TOOL_INSTALLATION_ID` is not in the
  environment (the normal case for a Dock-launched editor on macOS). When
  nothing resolves, the send is journalled as `skipped_no_installation_id`
  instead of the hook exiting silently with every health signal green.

### Work context: group by project, branch and forge, without a name leaving the machine

- A **forge repository identity** the machine computes for itself. The
  GitHub collector now takes its project digest from the shared derivation,
  so the same repository no longer arrives under two keys that can never
  meet, and the local side registers the forge identity beside its own.
- **`branchHash`** from the live Claude Code and Codex hooks: a salted digest
  under the same rule as the project digest. The branch name itself stays on
  the machine.
- **Hands-on versus supervising minutes.** The retrospective importer splits
  active time into hands-on and agent-supervising, gap-split over every
  event timestamp rather than prompts alone — one prompt can drive an hour
  of agent work, and the old reading under-counted exactly those sessions.
- **A deleted worktree folds into the repository it came from,** in both the
  live hooks and the importer, instead of freezing into a project of its own.
- The Claude Code plugin gains a **work-checkpoints skill** that reads the
  day's project slice from the Flow app's local MCP server, with a language
  guard on what it may say. Plugin version `0.2.0`.

### Signals the payload already carried

- The Claude Code hooks now capture **`autonomyMode`** (from the session's
  permission mode), **`modelClass`** (a `vendor:tier` reading of the session
  model where the host reports one) and whether a tool result was
  **user-modified**. None of the three can be recovered after the fact.
- The Codex hooks map the autonomy posture Codex was already sending onto the
  same vocabulary. The VS Code extension has no equivalent field to read, and
  its README now says so.
- The importer classifies each session's primary model into the same
  `modelClass` the live hooks write, through one shared classifier. Partial
  recognition degrades to `<vendor>:unknown`, never bare `unknown`.
- Classifier fixes: xAI is read as a vendor (`xai:grok`) instead of falling
  to `unknown`; a delegated model choice (`copilot/auto`, `default`) is
  `router:auto` rather than `unknown`; Claude Code's own `<synthetic>`
  notices no longer count as a model the session ran on.

### Contract

`@ascenda-one/tool-contract` declares `idempotencyKey`, the `autonomyMode` and
`modelClass` vocabularies (captured granular, read coarse — the wire stops
collapsing values at the edge), `branchHash`, the hands-on/supervising
metrics, and `EVENT_METADATA_FIELDS`, a runtime mirror of the metadata type
so a field the type knows cannot be silently dropped by a mapper.

### Housekeeping

- `@ascenda-one/agent-skills` is marked private: it ships as the Claude Code
  plugin from `main`, never as an npm tarball.
- Release notes come from this file. The workflow fails before building if
  the tag has no section here.
