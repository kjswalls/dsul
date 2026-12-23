# Offline use

Kirby's ask, 2026-12-23: use dsul with no network, on the phone and the desktop, and never lose a change.
Look picked the same day: a muted line beside the date, "Saved on this device", text first and a
crossed-out cloud at the right edge (on the phone it takes the date's place under Today).

| Step | What | State |
|---|---|---|
| 0 | `/api/app` answers 503, not 500, when the database is stalled, so the iPhone keeps the tap | #884 |
| 1a | Web: an item change that got no answer is kept in memory and sent again. No visible change | built |
| 1b | The same, kept on disk by account through a reload; the line; what a sign-out does | |
| 1c | Two devices changed one thing: the clash rules and the row note | |
| 2 | The web and desktop app open with no network | |
| 3 | iPhone: the planner on disk, and a durable queue | |
| 4 | Containers and the rest | |

Clash rules for 1c, told to Kirby with the mocks: the newest wins where that can be told, otherwise the
other device's stands with "Use mine"; ticks merge by day; notes keep both; deleted elsewhere stays deleted.

## Step 1a: `lib/unsaved.ts`

- **A register, not a journal.** One entry an item, saying where the person left it (these fields, this
  day ticked, deleted). A later change to a part replaces the earlier one.
- **An ordinary write is untouched:** nothing waiting for the item, and it leaves in the same tick with the
  same arguments. Only a write that got no answer makes an entry; from then every write to the item joins it.
- **Every item write goes through a door** in `planner-store.ts` (`dbCreateItem` … `dbSetItemSkip`), inserts
  included. A new item write must too. A door's promise settles when the change is delivered or refused.
  Whatever only has to leave AFTER an insert or a type switch waits for it to be *tried*
  (`afterItemCreatesTried`, `queueTypeSwitch`), never delivered: queued outside the register, an undo's
  older write would land on top of a newer edit.
- **Kept or refused.** Kept: no answer (`lib/db-errors.ts`), a lapsed session, a body with no database code.
  Refused: a coded answer. It rejects to the caller as before.
- **The order in an entry:** insert, type switch, restore, days, fields, and a delete last. Edits made
  before a delete are sent, because an undo sends only the restore.
- **An insert never loses words.** With its project or parent missing it is saved without them. A duplicate
  key means it had landed, and the row as it reads now goes over it.
- **Late landings.** A write that failed after 2s may still commit, so its item waits out 20s from the send.
- **0 rows is not "saved".** A lapsed session makes supabase-js write as nobody, which matches nothing and
  answers 200, so `lib/supabase.ts` refuses a write under the public key before it leaves. The register also
  checks, before every write, that the browser is signed in as the entry's owner.
- **While the planner is loading or its load failed** nothing waiting is sent and nothing new is kept:
  `lib/held-captures.ts` owns what is added then. The rows that land get what is waiting laid over them.
- **A catch-up leaves an item with something waiting alone,** baseline included, until it is sent.
- **Kill switch:** `NEXT_PUBLIC_OUTBOX=off` sends every write once and forgets it, as before.

Known gaps: containers and their memberships are not kept (a membership named at creation is, with its item);
a slow write overtaken by a newer one that succeeds can still land on top, as it always could; what is waiting
is lost when the tab closes, until 1b.
