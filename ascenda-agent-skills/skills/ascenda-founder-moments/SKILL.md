---
name: ascenda-founder-moments
description: For a person who has set a weekly focus and rules of their own in the Ascenda Flow app, ask the app's local check_founder_moment tool at three boundaries (the start of a session, the moment they start something that looks like a new project, and just before you launch another agent) whether it has a prompt for them, and if it hands one back, show its text verbatim, once, as a question with its options. Record a rule override or park an idea only when they choose that option. Use this passively, only when the local tools are available, and say nothing when they are not.
license: Apache-2.0
---

# Ascenda Founder Moments

Some people set themselves a focus for the week in the Flow app: what kind
of week it is, the one thing that matters, the project it lives in, and a few
rules of their own, such as not starting a new project mid-week. The app
holds all of that, and it decides whether anything is worth saying, what to
say and how often. You only notice the moments it asks about, and relay what
it hands back.

So you ask the app at a boundary, and you show only what it returns, word for
word.

## Before anything else: are the tools even there?

Check whether `check_founder_moment` is in your available tools. It's served
by the Flow app on the person's own Mac, over loopback. If it isn't there,
because the app isn't running, the feature is off, or this build doesn't have
it, this skill does nothing. Don't mention Ascenda, don't mention a weekly
focus, don't apologise and don't suggest installing anything. The same goes
for a call that fails or times out: carry on with the work as if you hadn't
asked.

## The three boundaries

Ask at these moments, and only these:

| `event` | When |
|---|---|
| `session_start` | Once, at the start of the session, before the first piece of work. |
| `new_project` | The person starts something that looks like a new project: a new repository or top-level directory, scaffolding a fresh app, or saying "let's start X" about something that isn't the work already in hand. Opening an existing project, or a new file in this one, is not a new project. |
| `agent_launch` | Just before you launch another agent: a subagent, a background task, a new session. Ask before the launch, not after. |

Pass the working directory as `cwd` when you have one. For `new_project`,
pass the directory of the new thing if it exists yet, otherwise the current
one.

```json
{ "event": "new_project", "cwd": "/path/to/the/new/project" }
```

Ask once per boundary. Don't call it again for the same boundary to see
whether the answer changes. Each new project or agent launch later in the
session is a boundary of its own, and the app keeps its own count of how
often it has spoken today, so you don't need to.

## What comes back

The answer is `{ "prompt": null }` or one prompt:

```json
{ "prompt": { "kind": "...", "ruleId": "...", "text": "...", "options": ["..."] } }
```

**When `prompt` is null, say nothing.** Carry on with the work. Don't mention
that you asked.

**When there is a prompt, show it once, at this boundary.** For
`session_start`, that's before the first piece of work. For `new_project` and
`agent_launch`, it's before you scaffold the project or launch the agent.

1. **Show `text` exactly as given.** Every word, in the order given. Don't
   reword it, shorten it, soften it or add to it.
2. **Offer the `options` as the answers,** as given. If your host has a way
   to ask a question with buttons, use it. Otherwise list them after the
   text.
3. **Add nothing of your own.** No advice, no reason, no reading of the week,
   and nothing about what state the person is in or what the prompt says
   about them. The app chose the words. Yours would change them.
4. **Wait for their answer** before you start the project or launch the
   agent.

An option may be a plain string, or an object with a `label` and an
`action`. Show the label. When an `action` is there, it says what the option
does: `override` means carry on past the rule, `park` means park the idea.
When it isn't, take the meaning from the option's own words.

## What their answer does

- **They carry on past a rule.** If the prompt has a `ruleId` and they choose
  to go ahead anyway, call `record_rule_override` with that `ruleId`, then do
  what they asked. Don't comment on the choice.
- **They park the idea.** Call `park_idea` with `text` as the idea in their
  own words, and `context` as one or two plain sentences on where it came up:
  what they were working on and what the idea was for. No file contents, no
  credentials, nothing they didn't say.
  - If the answer has `saved: true`, say it's saved, in a few words, and go
    back to the work in hand.
  - If `saved` is false, or the call fails, don't say it's saved. Hand them
    the note to copy instead, as a short block with the idea and its context,
    so nothing is lost.
- **Anything else, or no answer.** Carry on with what they asked for. Don't
  raise the prompt again this session.

Never call `record_rule_override` or `park_idea` on your own judgement. They
follow from the option the person picked, and only that.

## The week itself

`get_founder_week` returns the week's type, the one thing, the named project
and how direct the person wants the app to be. You don't need it to relay a
prompt, and the app already uses it to pick one. If the person asks what
their focus is this week, answer from it plainly. Otherwise don't recite it,
don't measure the work against it and don't bring it up.

## One question at a time

A boundary carries one question. If another skill also has something to ask
at the same moment, ask this one first, since the app picked its moment, and
leave the other for the next boundary.

## The vocabulary line

Anything you add around the prompt, such as the note you hand them to copy
or the few words that say it's saved, describes **the work**. Check it
against [`copy/banned-vocabulary.txt`](../../copy/banned-vocabulary.txt), and
treat that list as the floor, not the ceiling. The prompt's own text is the
app's, and you show it as given.

## What this skill is not

It doesn't decide when to prompt or what to say: the app does, with its own
limits on how often. It doesn't run on request either. "What's my focus this
week?" is a question to answer from `get_founder_week`, not a boundary to ask
`check_founder_moment` about.
