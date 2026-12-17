# Interactive preview: edits on the cached planner, replayed at the landing

**Status (2026-12-17):** phase 1 of 4 built (the queue, the replay and the guard; no
visible change, the rows are still `inert`). Kirby's ask, thread "Make cached planner
rows interactive while loading": "option 1.5", between a few queued verbs and a fully
live preview. Read [instant-planner.md](instant-planner.md) first: this plan changes
one of its rules ("Something you can act on: every store write refuses") for a short,
named list of verbs and nothing else.

## The rule

A queued verb runs **twice**:

1. **Display pass**, at once, on the cached rows, so the tick or rename shows the
   moment it is made. It writes nothing: planner-store's item doors
   (`dbUpdateItem`, `dbSetItemCompletion`, `dbSetItemSkip` and the rest, through
   `afterHeldItemCreate`) return at once while `previewPass === 'display'`. No
   history (the load holds the suppressor, and the pass holds it too), no label left
   armed, no offers, no mod events. The tick's celebration plays here.
2. **Replay**, right after the fresh landing's `set()`, in the same task: the same
   store action with the arguments pinned at the display pass, against the fresh
   rows. The only pass that writes. An ordinary action: its own history entry (so it
   can be undone), its writes, its offers and mod events. The celebration does not
   play again.

Holding the write for the load's 1 to 2 seconds costs nothing, and it is what keeps a
write from racing the load's own read. A reorder (phase 3) needs it most: its order
values come from the neighbours, which have to be the fresh ones.

## Conflicts: the other device wins

Each verb names its **facet**, the slice of the row it reads and writes
([lib/preview-intents.ts](../../lib/preview-intents.ts) `QUEUED_VERBS`). The intent
keeps the facet as the cache had it (`before`) and as the display pass left it
(`target`). At replay, against the row as it now stands:

| Row now | Outcome |
|---|---|
| equals `target` | `already`: nothing to do, silently |
| equals `before` | `applied`: replay the verb |
| anything else | `changed`: another device changed it since the cache was saved. Theirs stands; the intent is dropped and reported |
| missing | `gone`: deleted elsewhere, dropped and reported |

Steps on the same facet of the same item **coalesce into one intent** (`recordIntent`,
keyed by item and the verb's `family`): the first step's `before`, the last step's
`target`, every step kept in order. A chain is judged once, end to end, and when it
applies every step replays in order. Judged step by step, a chain could revert another
device's change: the phone completes a task, this tab ticked then unticked it, step one
reads as already done, and step two would untick the phone's. A chain that ends where it
began (tick, untick) is dropped with nothing to replay. Only the fields a verb touches are
compared, so a phone's notes and this tab's rename never collide. Kirby, 2026-12-17: "we
might overwrite some notes you added on your phone" is why it is the other device that
wins, and why **notes are never queued** (`QUEUED_EDIT_FIELDS`).

What a facet holds, and why:

- **Every facet carries the row's kind** (type, or custom type). A type changed elsewhere
  keeps the id, and the verb's write would no-op; it reads as `changed`.
- **A per-day row** (a habit, a recurring item, a step of a habit that ticks its steps
  daily) is judged on that day's completion, skip and count, **never its scalar status**,
  which the last toggle on any day overwrites: a phone ticking yesterday must not drop
  today's tick. A one-off is judged on its status.
- **The day is pinned as a string** at the display pass (`QueuedVerbSpec.day`), and the
  replay re-aims the Date argument at that string (`dateForDay`) in the timezone as it
  then stands. The saved timezone lands asynchronously after sign-in, often after the
  preview paints, so the same Date can name a neighbouring day by the landing.
- **A one-off's toggle** reads its direction from the row, so `pinTarget` replays it as
  the status it reached, never as another flip. A one-off is called with no date on
  purpose (its event's day is its startDate), so a missing date stays missing.

The replay never throws out of the landing: a replay that failed must not make a load that
landed read as failed. A verb that found nothing to do leaves no label armed.

## What is queued, by phase

| Phase | Verbs | State |
|---|---|---|
| 1 | `toggleTaskStatus`, `toggleHabitStatus`, `setItemSkipped`, `updateTask`/`updateHabit` with `title` only | built, rows still inert |
| 2 | the same, made reachable: ticks, skips, inline rename lift `inert` on their controls; the settle skips rows the person touched; the conflict note | mock first |
| 3 | grid drag (time, day, bucket, to and from Braindump), `reorderItems`, resize; the landing waits for a drag in flight (cap ~10s) | |
| 4 | item panel single fields: title, time, duration, project. Never notes | |

**Never queued:** delete and trash, multi-select and bulk verbs, containers, a type
change, the leftovers fold's carry and let-go, AI, recipes, mods, Organize, undo and redo
(Kirby, 2026-12-17). Everything not in `QUEUED_VERBS` is still refused by
[preview-write-guard.ts](../../lib/preview-write-guard.ts), deny by default.

To queue a verb: its whole effect is captured by its facet, every write it makes goes
through the held item doors (the test asserts no db call on the display pass), running it
again on fresh rows means the same thing, and the literal in
`tests/unit/preview-intents.test.ts` names it.

## When a preview takes edits

`previewEditable`, set with the cached slices and cleared in every `set()` that clears
`isPreview`. True only when:

- `NEXT_PUBLIC_PLANNER_PREVIEW` is not `look` (look-only, the preview as it was before)
  or `off` (`PREVIEW_EDITS`);
- the copy's `baseAt` is under a day old (`PREVIEW_EDIT_MAX_AGE_MS`). The TTL keeps a
  copy for 7 days, but a copy days old has moved under the person, and more of what they
  did would be dropped as changed. An older copy stays look-only.

A verb on a row the cache does not have, an argument shape the verb does not queue (a
notes edit), a call from inside a batch (a bulk verb or recipe looping it, which would
replay as N entries instead of one), or a full queue (`MAX_PREVIEW_INTENTS`, 200) is
refused as before.

## The queue's life

`usePreviewIntents` (zustand, memory only, never persisted). It belongs to one account:
`identifyUser` with a different account and `clearStore` empty it, and `takeIntents`
drops another account's. A **failed load keeps it**: the cached rows go (as before), and
the queue replays when a later load for the account lands (Retry). An intent older than
the edit max age (a day) expires instead, reported as `expired`. A reload loses it.
`lastReplay` holds the last landing's `{ applied, skipped[] }` for the sync line's note
(phase 2), and is null after a landing that replayed nothing.

## Known limits

- A reload or a closed tab before the landing loses the queue, as it loses anything
  typed into a form.
- Over-strict on purpose: a habit whose count for the day changed elsewhere drops a tick
  made here, though the two might have agreed.
- A replayed tick raises the undo strip ("Complete task: …" is in `SIGNIFICANT_ACTIONS`)
  a second or two after the tick, and with several intents only the last raises it.
  Phase 2 decides whether that is right.
- The tick's celebration plays on the display pass; if the replay is then dropped, the
  person saw confetti for a tick that did not stick. The phase 2 note is the answer.
