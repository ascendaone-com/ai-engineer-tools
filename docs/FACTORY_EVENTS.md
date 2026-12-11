# Factory events

A proposed format for what happens to a piece of work as it moves through a
software factory: it entered a stage, it waited, it came back, it merged.

We're building this for the Flow app, which needs to show where a change's
time went, and we're building it privacy first: the format carries what
happened to the work and never the work. It's v0, and nothing in this
repository emits it yet. If you run a factory or build views on one, open an
issue and say what's missing.

The [agent event format](./EVENT_FORMAT.md) records one agent session: prompts,
tool calls, approvals. Factory events sit a layer above. They follow the work
across sessions, people and CI, and they link back down to the sessions.

## Principles

1. **One stream per factory.** Every event names the factory it came from.
2. **A factory keeps its own stages.** The format doesn't fix a workflow.
3. **Metadata only.** No titles, prompts, code, comments or people.
4. **Every fact says how it's known.** Seen, reported, or worked out.
5. **Not recorded is not zero.** A factory declares what it can see, and a
   reader shows the rest as unknown.
6. **Waits are first-class.** A wait has a start, an end and a cause.

## Built on CloudEvents and CDEvents

The envelope is [CloudEvents 1.0](https://github.com/cloudevents/spec). The
payload is a [CDEvents 0.5](https://github.com/cdevents/spec) event, bound as
the CDEvents CloudEvents binding says: `id`, `source`, `type` and `time` copy
the CDEvents context, and the CloudEvents `subject` is the subject's id.

Where CDEvents already has an event, this format uses it:

| What happened | Type |
| --- | --- |
| A pull request opened | `dev.cdevents.change.created` |
| It was updated | `dev.cdevents.change.updated` |
| It was reviewed | `dev.cdevents.change.reviewed` |
| It merged | `dev.cdevents.change.merged` |
| It was closed unmerged | `dev.cdevents.change.abandoned` |
| A CI run queued, started or finished | `dev.cdevents.pipelinerun.*` |

CDEvents has no card, no wait and no "sent back", so those are custom events
in the form it reserves for them:

| What happened | Type | Content |
| --- | --- | --- |
| A card entered a stage | `dev.cdeventsx.factory-card.moved.0.1.0` | `stage`, `stageClass`, `fromStage` |
| A card went back to an earlier stage | `dev.cdeventsx.factory-card.returned.0.1.0` | `stage`, `stageClass`, `fromStage` |
| A card started waiting | `dev.cdeventsx.factory-card.waiting.0.1.0` | `stage`, `waitingOn` |
| The wait ended | `dev.cdeventsx.factory-card.resumed.0.1.0` | `stage`, `waitingOn` |
| The factory says what it can see | `dev.cdeventsx.factory-coverage.declared.0.1.0` | `observes` |

A card is the unit of work the factory tracks. A card event links to the
change event it follows from with a CDEvents `RELATION` link, by `contextId`.

## Fields

On every card event, inside `subject.content`:

| Field | Values | |
| --- | --- | --- |
| `stage` | The factory's own key, matching `^[a-z0-9_]{1,32}$` | Required on card events. |
| `stageClass` | `queue`, `work`, `review`, `gate`, `done`, `other` | Lets a view compare factories without knowing their words. |
| `fromStage` | A stage key | On `moved` and `returned`. |
| `waitingOn` | `human`, `ci`, `capacity`, `dependency`, `usage_limit`, `unknown` | On `waiting` and `resumed`. Never says which human. |
| `basis` | `observed`, `reported`, `inferred` | Required. See below. |
| `observer` | `agent_hook`, `forge`, `tracker`, `ci`, `factory_runtime` | Required. What saw it. |
| `sessionIds` | Agent session ids | Optional. The join down to [agent events](../packages/agent-events/). |

Durations aren't sent. A reader subtracts.

An example, as the CloudEvents data:

```json
{
  "context": {
    "specversion": "0.5.1",
    "id": "3f6c1d0e-8a57-4c1b-9d7e-5b2a4c8e1f90",
    "source": "https://factory.example/platform",
    "type": "dev.cdeventsx.factory-card.waiting.0.1.0",
    "timestamp": "2026-12-11T03:14:07Z"
  },
  "subject": {
    "id": "c9a4e1b27d3f8056",
    "content": {
      "stage": "review",
      "stageClass": "review",
      "waitingOn": "human",
      "basis": "observed",
      "observer": "forge"
    }
  }
}
```

## How a fact is known

- `observed`: a hook, a webhook or the runtime saw it happen.
- `reported`: another tool said so, and the factory passed it on.
- `inferred`: the factory worked it out. A card "returned" because new
  commits landed after a review is a guess, and says so.

A reader that can't show `basis` leaves `inferred` events out.

## Coverage

A factory sends `factory-coverage.declared` when it starts, and again when
what it can see changes. `observes` lists each event type it can produce and
the `basis` it would carry:

```json
"observes": [
  { "type": "dev.cdevents.change.merged", "basis": "observed" },
  { "type": "dev.cdeventsx.factory-card.waiting", "basis": "observed" },
  { "type": "dev.cdeventsx.factory-card.returned", "basis": "inferred" }
]
```

Anything outside the list is not recorded. A factory with no tracker
connected doesn't report zero cards sent back. It reports nothing for that
row, and a view should say so.

## Privacy

The format is stricter than CDEvents here, on purpose.

**Not allowed:** `customData`, `description` on `change.created`, repository
names or URLs, CDEvents `domainId` links (they spell out `owner:repo:pr:42`),
and any field holding a title, a prompt, a diff, a comment or a person.
Schemas are closed, so an extra field is an error.

**Card ids are opaque.** Don't derive one from a ticket key: `PROJ-123` is
short and countable, and a digest of it can be guessed back. A producer in
this repository would use a digest of the
[repository key](./PRIVACY.md#local-first) and the pull request number, or a random local
id when repository keys are off.

**Stage keys are short and constrained.** The label a person reads
("Waiting on legal") stays with the factory. The key and the class are what
travel.

**No actors.** A card in review is waiting on someone. The format never says
who, and a view built on it shouldn't work it out. Show a person their own
cards in full. Show a team stage durations across cards.

## What it's for

- Time per change, split: four hours building, two on CI, two days in review.
- Waits ranked by cause.
- How often work comes back after review.
- How many changes are open at once.

It isn't for ranking people or timing reviewers.

## Where CDEvents falls short

Three gaps this format works around. Each would be better fixed there.

- `change.reviewed` has no outcome field, so approved and changes-requested
  look the same. That's why `card.returned` exists.
- Nothing models a wait. `pipelinerun.queued` is a CI queue only.
- Ticket events aren't used here. A ticket carries its text.

## Compatibility

v0 can change in any release. Ignore fields and types you don't know. The
version at the end of each custom type moves when that event changes.
