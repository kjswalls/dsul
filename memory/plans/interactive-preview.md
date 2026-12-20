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
| 1 | `toggleTaskStatus`, `toggleHabitStatus`, `setItemSkipped`, `updateTask`/`updateHabit` with `title` only | built |
| 2 | ticks (row checkbox, schedule block checkbox) and inline rename made reachable; the conflict note | built |
| 3 | skips and the row keys (Next day, Reschedule, Braindump, the count stepper), drag (time, day, bucket, to and from Braindump), `reorderItems`, resize (`updateTask`/`updateHabit` with `startTime`, `duration`, `timeBucket`); the landing waits for a drag or resize in flight | built |
| 4 | the item panel (and the /item page, the phone's drawer): title, time (bucket and clock time), length, project. Never notes | built |

**Never queued:** delete and trash, multi-select and bulk verbs, containers, a type
change, the leftovers fold's carry and let-go, AI, recipes, mods, Organize, undo and redo
(Kirby, 2026-12-17). Everything not in `QUEUED_VERBS` is still refused by
[preview-write-guard.ts](../../lib/preview-write-guard.ts), deny by default.

To queue a verb: its whole effect is captured by its facet, every write it makes goes
through the held item doors (the test asserts no db call on the display pass), running it
again on fresh rows means the same thing, and the literal in
`tests/unit/preview-intents.test.ts` names it.

## Where a row sits: one facet (phase 3)

Every verb that moves a row (`scheduleTask`, `assignTaskToBucket`, `unscheduleTask`,
`moveTaskToDate`, `scheduleHabit`, `assignHabitToBucket`, and an edit of `startTime`,
`duration` or `timeBucket`) is judged on ONE facet, `PLACE_FIELDS` (day, scheduled,
bucket, time, length, project block), family `place`. So a drag, a resize and another
drag are one chain, judged from where the cache had the row to where the last step left
it; as separate facets, the resize would find its `before` moved by the drag replayed
ahead of it and call the person's own drag a conflict. An edit mixing the title with a
place field is refused. `reorderItems` is judged on the `order` of every row in its
sequence (`FacetContext.rowOf`), keyed on the set of rows. Not queued: group drops,
pausing (a habit dropped on the braindump), filing on Atlas, a container's own order
(`commitReorderIn`), and `moveTaskToProjectBlock`, which reads the selected day when it
runs and so cannot be pinned.

**The landing waits for a gesture.** A drag (drag-store's `startDrag`/`endDrag`) and a
schedule block's resize hold the landing ([landing-hold.ts](../../lib/landing-hold.ts));
initializeStore, with the preview up, waits for every hold to go, capped at
`LANDING_HOLD_CAP_MS` (10s) so a lost release never keeps the fresh data out.

## What the person can press (phases 2 and 3)

An editable preview lifts `inert` from the view root (desktop `ViewRouter`, phone
`MobileViewRouter`, and since phase 3 the braindump's list; Zen stays inert) and installs one capture-phase gate
on it, [preview-edit-gate.ts](../../lib/preview-edit-gate.ts). It stops every press,
hover and drag start before React, dnd-kit or a swipe sees it, except on an element marked
`data-preview-ok`:

- `tap`, a checkbox or a row key (Next day, Reschedule, Braindump, Skip, Unskip, the
  count stepper): its click (keyboard Enter and Space keep their default, which is that
  click);
- `rename`, a row title on a pointer device: its double-click (the clicks before it
  would open the panel);
- `drag`, a row or a schedule block (and its resize handles): presses, releases and
  hovers, so dnd-kit, a resize, a swipe and the hover keys work; never a click (it would
  open the item) or the right-click menu;
- `field`, the rename input: everything.
- `fold`, a routine's or project's fold head: its click, which folds or unfolds it (a
  view-store change, nothing queued). Like `open`, it never reaches a control inside the
  head, so the name (which opens the container, still locked) stays shut and the chevron
  carries its own `tap`. Added 2026-12-20. Folds still reopen as they were left
  (view-store persists `openRoutineFolds`); Kirby kept that for now.

An element answers to every mark on it and its ancestors, so a checkbox in a draggable
row is `tap` and `drag`. The braindump's list takes the same gate, so its rows drag out.

Keys pass on to the document (Ctrl+K and the rest still work with focus on a checkbox),
except the ones a row, a menu or a drag sensor acts on (Enter, Space, arrows, ContextMenu,
F10, F2, Delete, Backspace). Under `data-preview-edit`, a hover key with no mark (Delete)
is not drawn (globals.css). A new
control that should work on the cached planner takes a mark, and its verb must be queued.

## The conflict note (phase 2)

Kirby's pick, 2026-12-17: A1, a muted line under the row's title (the row opens by one
line, "with nice elegant animations for in and out"), and B, a line under the header,
for anything a row cannot carry. [preview-replay-notes.ts](../../lib/preview-replay-notes.ts)
decides once per replay, after the landing's settle is over plus `AFTER_SETTLE_MS` (so the
growing row is never taken for a follow-up commit and glided): each skipped intent whose row
is wholly on screen in the view goes to that row (by settle key, so an item drawn twice says
it once), and the rest (deleted, off screen, a schedule block, the skipped strip) go to the
line. Row notes last `ROW_NOTE_MS` (6s), the line `LINE_NOTE_MS` (8s) or until its ✕;
"Show" opens the one item it names. Copy: "Your tick wasn’t kept: it changed on another
device", the line naming the item.

Motion (globals.css, "the note on a row"): the row's margin opens (keyframes, since dnd-kit
owns its inline transition), the line comes in from a slight blur and lift; going, the
line fades first and the row closes behind it. Ink only, no lime. Reduced motion: no motion.
The decider is installed by `PreviewReplayLine` (counted, so two shells decide once).

## The item panel (phase 4)

A row's or block's plain click opens the item (`open` mark). `edit-item` is the one data
slot ui-store opens at once over a preview that takes edits (`opensOverEditablePreview`;
every other data slot, and the item on the phone's Ask tab, still defers to the landing),
and the open panel follows its row onto the fresh data. `open` counts only when no
control (a button, link, field, `role="button"` that is not dnd-kit's draggable) sits
between the target and the marked row, so a row's own unmarked keys take no click, and a
Ctrl/⌘- or Shift-click (multi-select) is refused. The braindump capsule is a
`data-row-actions` cluster too, so its Delete is not drawn; its Move to today is `tap`. The
phone braindump's ⋯ is hidden.

While the cached planner shows, ItemDialogInner gates its own surface (by ref, so the
modal's late portal and the kept planner's hidden copy can't fool it) in STRICT mode:
besides the usual gate, a field with no mark takes no caret (its mousedown is cancelled)
and, reached by Tab, no key, `beforeinput`, paste, cut or drop. Marked: the title
(`field`), the Time and project chips (`tap`; their pickers are portaled outside the gate),
the Done tick, Done, and the header keys (back, ✕, Reschedule, ⋯, open as page). ⋯ keeps
only History and Copy: its verbs, Attach, AI ▸ and Delete (the panel's own confirm, not
ui-store's) are not drawn, nor is the header's Attach, and the project picker offers no
"New project". A note under the header says why: "Still syncing. Until it’s done, you can
change the title and any time, length or project it already has."

The panel autosaves the touched fields in one `updateTask`; a queued edit is judged on one
facet, so while previewing `commitEdit` sends only the keys that differ from the live row
(the modal saves every DRAFT_KEY) as parts (`splitEditForPreview`: the place fields as one
part, every other field alone, so a title is not dropped with a project changed elsewhere).
`project` joins `QUEUED_EDIT_FIELDS`. A task parked in a project block keeps its project
while previewing (the release writes stash fields the queue does not take).

Known limits: an unset time or project can't be added (the "+ Add property" seed is
gated); a row can't be opened from the keyboard (Enter is a row key); IME composition into
an unmarked field can't be cancelled, so it shows and is refused at save; the chip shows a
refused project change on a block-parked task until the panel closes.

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
`lastReplay` holds the last landing's `{ applied, skipped[] }` (each skip with `what`, for
the note's copy), and is null after a landing that replayed nothing.

## Known limits

- A reload or a closed tab before the landing loses the queue, as it loses anything
  typed into a form.
- A move is also checked against the gate it passed (`moveGuardOf`: status, repeat,
  milestone): changed elsewhere since the cache, the move is dropped as changed.
- A popover opened from a row key (Reschedule) does not close on a click on the
  canvas, since the gate stops that pointerdown; Escape or a pick closes it.
- A press with nothing behind it still does nothing: a container's own reorder, a group
  drop, a habit dropped on the braindump (pause), the phone's long-hold sheet's other
  actions, and the item panel (phase 4) spring back or are refused by the guard.
- Over-strict on purpose: a habit whose count for the day changed elsewhere drops a tick
  made here, though the two might have agreed.
- A replayed tick raises the undo strip ("Complete task: …" is in `SIGNIFICANT_ACTIONS`)
  a second or two after the tick, and with several intents only the last raises it. Kept:
  it is the first moment the tick can be undone.
- The tick's celebration plays on the display pass; if the replay is then dropped, the
  person saw confetti for a tick that did not stick. The note says so.
