# Offline use

Kirby's ask, 2026-12-23: use dsul with no network, on the phone and the desktop, and never lose a change.
Look picked the same day: a muted line beside the date, "Saved on this device", text first and a
crossed-out cloud at the right edge (on the phone it takes the date's place under Today).

| Step | What | State |
|---|---|---|
| 0 | `/api/app` answers 503, not 500, when the database is stalled, so the iPhone keeps the tap | #884 |
| 1a | Web: an item change that got no answer is kept in memory and sent again. No visible change | built |
| 1b | The same, kept on disk by account through a reload; the line; what a sign-out does | built |
| 1c | Two devices changed one thing: the clash rules and the row note | built |
| 2 | The web and desktop app open with no network | built |
| 3a | iPhone: opens and saves with no connection | built |
| 3b | iPhone: the clash rules, the note, "Use mine" | built |
| 4 | Web: projects, routines, seasons and goals kept too | Built |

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

Known gaps, before step 4: containers and their memberships are not kept (a membership named at creation is, with its item);
a slow write overtaken by a newer one that succeeds can still land on top, as it always could.

## Step 1b: the disk, the line, signing out

- **`lib/unsaved-disk.ts`**, a database of its own (`dsul-unsaved`), keyed by account, tab and item. Never cleared
  in doubt: it is the only copy. A different account signing in neither sees nor drops it.
- **One sender.** A record names its tab, which holds a Web Lock while it lives. A load, or coming back to the
  page, takes over records whose tab is gone (`adoptUnsaved`), writes them as its own, then drops the old ones.
- **A write still unanswered after 1s is on the disk too** (`UNANSWERED_MS`), in case the tab closes on a stalled
  server. It goes with the answer.
- **The line** (`hooks/use-saved-here.ts`, `components/shell/saved-here-line.tsx`): after 10s of waiting, "Saved on
  this device" and the cloud; on the phone it takes the date's place. Then "Syncing 3 changes", then nothing. A
  change that got through sooner is never mentioned. If the device would not keep it: "Not saved yet. Keep dsul open."
- **Signing out on purpose** goes through `lib/sign-out.ts` from every button: one more try, then a question, and
  only a sign-out that worked throws anything away. It counts the disk too: Settings opened by its own address
  never loads the planner, and another tab may be keeping something. A session that ends by itself keeps everything.
- **An older value never comes back over a newer one from this browser.** Each part of an entry carries when it was
  set. Two records merge part by part, a page skips what it has written itself since, and a newer write takes its
  part out of a slower one's note.

## Step 1c: two devices changed one thing

The rules were told to Kirby with the mocks, 2026-12-23. `lib/unsaved-clash.ts` holds them, pure and tested.

- **Asked only of a change that waited**, right before it is sent: a pass reads the rows it is about (trashed ones
  too) and `meet()` settles each. An ordinary write is not checked, as before.
- **What counts as theirs:** a value the server holds that this browser has never known it to hold. `known` on an
  entry has, for each part, what the server held first and then every value of ours that may have got there, on the
  disk before it leaves. No `known` (a row never seen on the server) means nothing is judged.
- **Newest wins only when it can be told:** the server dates a row, not its fields, so ours stands when it was made
  over 10s after the row last changed. Otherwise theirs stands, with "Use mine".
- **Days merge:** done beats skipped, either beats neither; a count takes the higher. **Notes keep both** words, line
  by line. **Deleted elsewhere stays deleted**; a step added under a deleted task is kept as a task of its own.
- **Fields that mean one thing go together** (day and time, project and its id). "Use mine" puts the whole place back.
- **An item in the person's hands waits** (`setItemsInHand`: open, being renamed, dragged), when there is a clash.
- **The server's side moves with every write it takes** (`noteSaved`), or our own newer edit would read as theirs.
  What it takes while a catch-up is reading is put onto the next baseline.
- **Undo:** a snapshot takes theirs for a field that gave way, and for days, counts and streaks takes only what moved,
  so undoing our tick never takes off another device's.
- **The note** is the preview's (`lib/preview-replay-notes.ts`): on the row, else the line under the header. An offer
  stays 30s, is not shown to a page out of sight, and is said again until it has been up.

Known gaps: an offer not read yet is lost with a reload. A device whose clock runs ahead always counts as newest.

## Step 2: opening with no network

- **The page** (`lib/sw/shell.ts`, wired in `app/sw.ts`): the worker keeps the prerendered planner and one page per
  detail kind, only when every script a page names is in its own precache, so a page never opens beside another
  build's chunks. The network goes first; the kept page answers after 4s, on a 5xx, or with no network. Settings and the
  other pages open the planner instead. Sign-in, `/api` and anything with `?code` are left alone. The desktop app needed no change.
- **The worker may never hold a page up** (2026-12-23: Kirby's phone, on weak WiFi, sat on a white page until Edge was
  restarted; a stalled request with nothing kept yet did wait for ever, though which wait it was on the phone is not known). So
  the network's answer never waits on the cache, activation waits on nothing of ours, every request is given up on and
  dropped, and after 25s with nothing to show the worker answers with a page that says so and offers "Try again".
- **An old copy of the page after a deploy** (2026-12-31, Kirby: reopening the phone's browser sometimes showed a blank page
  until a refresh). A dropped tab is opened again from the browser's own HTTP cache, `must-revalidate` or not. Once the new
  worker has dropped the old build's files, that HTML names files that are 404. WebKit never asks the worker for such a
  load, so the page saves itself: one that cannot start reloads once (`lib/boot-recovery.ts`). Chromium does ask, and the
  worker sends page loads `no-cache`. Reproduced and checked in WebKitGTK: load a build, deploy another, let its worker
  activate, go back with the page cache off.
- **Moves inside the app** (2026-12-23, Kirby: moving between pages was slow offline): Next asks for the next page's payload
  (`RSC: 1`) and loads the whole app again when that fails, so each tap was a cold start, and on a stalled connection it
  hung. The worker keeps those payloads too (the planner, the detail kinds, Settings and its panes, the ledger), under the
  same own-build rule, and answers after 400ms, on a 5xx or with no network. Measured on a production build: about 0.1s
  offline and 0.5s stalled, in Chromium and WebKitGTK. Prefetches are left alone. An extension's own settings page is not
  kept, and reloading Settings with no network still opens the planner.
- **Who:** `getSession()` can hold for 30s on a token it cannot refresh, so after 1s the stored sign-in is used as it
  stands (`lib/stored-session.ts`), only for the account this browser's data belongs to.
- **Nobody signed in reads nothing.** `lib/supabase.ts` refuses every database call under the public key, reads too: an
  empty answer would read as an account with nothing in it.
- **The planner** (`isOffline` in planner-store): a load with no answer (none in 12s, or at once with no network) opens this
  browser's copy as an ordinary planner, with the copy as the catch-up's baseline. A coded refusal still fails the load.
  The copy may be 30 days old here (a preview's limit is 7), dated by the last catch-up the server answered.
- **Nothing acts by itself on it.** Whatever runs unasked gates on `selectPlannerFresh`, never `selectPlannerLoaded`.
- **Only kept verbs run** (`OFFLINE_VERBS`, deny by default). Anything else is refused with a word about why. A verb
  joins the list only if all it writes goes through the item doors or, since step 4, the container doors.
- **Back online** (`hooks/use-back-online.ts`, in the provider, since a detail page has no AppShell): tries on a clock, `online`
  and focus. The first catch-up answered ends it. An item's own page is not held then, or it would keep the copy for good; it
  waits for the typing to stop and is seeded again.
- **A stolen sign-in lock** leaves a page that can never reach the server (auth-js answers every call with the failed
  start-up), so such a page reloads itself once nothing is open and everything is on the disk.
- **Settings and trips** are kept in localStorage. A settings change that never got there is sent by the next read that
  does (never the pledge settings). An item added during a trip stays on the trip's keep list until the server is told.
- **Kill switch:** `NEXT_PUBLIC_OFFLINE_SHELL=off` drops the kept pages and goes back to a failed load.
- **Testing:** `next dev` has no worker. Build and start with `.env.test`, then `E2E_BUILT=1 E2E_BASE_URL=… playwright test offline`.

Known gaps: an unsent setting always wins over one changed later on another device. The first visit to a new build has to
finish installing before that build opens offline.

## Step 3a: the iPhone

- **On disk** (`ios/Dsul/Data/PlannerKeep.swift`): the planner route's last answer, byte for byte, and every write since, as
  intents (`PlannerSync.Write`, now Codable). A write that landed stays until the next answer is kept, or an offline launch would
  show it undone. The spelling is read by every later version: add cases, never rename one (`theStoredSpelling`).
- **The queue** (`PlannerSync`): a write that never got there stops it (`waiting`). Writes wait at launch too, until the first
  fetch. The way out is always a fetch: the answer is applied, what waits is played on it (`SamplePlanner.replay`; what changes
  nothing there, or is about something gone, is dropped), and then it is sent. So containers and memberships wait like the rest.
- **What isn't an answer:** no connection, any 5xx, 429, or a refusal with no code of ours (a firewall's page). A coded 4xx is
  final and goes back as before. A write a working server fails 20 times is given up, or it would hold the rest for good.
- **Tries** go out on a clock, when a network returns (`NetworkWatch`) and on opening the app. A background refresh with no window
  sends what waits too, before it plans notifications.
- **Notifications:** Done is the queue's once it holds it (`Settled.kept`); a snooze stays the outbox's, which knows its minutes.
  Until the server has answered, an item the kept planner lacks proves nothing: a tap on its cue waits.
- **Signing out** asks when something waits, then deletes both files. A session the server ended keeps the writes for the same
  person. Anyone else signing in deletes them.
- **The line** takes the date's place under Today (`SavedHere`, the port of hooks/use-saved-here.ts).

Known gaps: a pause is stamped when the server gets it, so a pause made offline yesterday starts today. Settings switches and
Trash restores still need a connection. The app's model code runs on Linux: scripts in the project files, `ios-app/linux-shim`.

## Step 3b: the iPhone, two devices changed one thing

Step 1c's rules, asked of waiting writes instead of fields: `judgeWaiting` in `ios/DsulCore/Sources/DsulCore/WaitingClash.swift`,
called by `PlannerSync.judge` (ClashModel.swift) when the queue resumes, before anything is played on the server's answer.

- **What each write was made on** is the first waiting write's `Before`, and every step from there is played again, so a value the
  phone itself passed through (a write that landed with its answer lost) is never taken for another device's.
- **When the row changed** is `updatedAt` on each item of the planner route, sent only there (`withChangedAt`, lib/item-created.ts).
- **A write is kept or dropped whole.** One that lost any part is dropped, and "Use mine" plays it again on the row as it is now.
  It also plays what came later about the same thing, or an older word of ours would go over a newer.
  A move that wins therefore keeps a time the other device set, where the web puts the whole place back.
- **The note** is the pill over the field, not a line on the row: it shows on every tab, and one place does for a row that is
  off screen or gone. 30 seconds, counted only while dsul is in front with no sheet over it.
- **A tick over their skip** goes out behind an unskip, since the route refuses a tick on a skipped day.
- **Something new under a parent (or in a routine) deleted elsewhere** is kept on its own.
- **With nobody looking** (dsul in the background, or a headless send) a clash that would be said is left waiting, with the kept planner that tells it.

Known gaps: containers and memberships are still played as they were made, last one in wins (step 4). An offer not read yet is
lost if dsul is closed.

## Step 4: the web's containers

`lib/unsaved-containers.ts` is the same register for projects, routines, seasons and goals. `lib/unsaved.ts` owns the disk
(one database, container records told apart by their `container` key), the clock, the counts and the pass, and lends them
through `hostContainers`. Planner-store's container doors all leave through `sendContainer`.

- **What points at a row waits for it.** A pass sends projects, then items, then routines, goals and seasons. An item filed
  in a project whose insert is not in, and a container holding an item (or a season a routine) whose insert is not in, stays
  behind. Sent early, the first is refused or loses its project, the second loses the member without a word.
- **A member list is a difference, not a value.** What was put in, taken out or moved here since the server's last known list
  is laid over the list it holds now (`mergeLists`), so two devices adding to one routine both do. It never clashes. It is judged against every
  list the server may have held (the last known, then ours that may have landed), never one: a member taken out after a
  put-in that landed unheard would come back. Two tabs' lists merge the same way. A
  goal's three lists are one: an item put in one of them here leaves whichever it is in there.
- Fields follow 1c's rules, in the groups that only make sense together (a pause, a season's dates, a goal's state, a
  project's block). Notes keep both. What gave way is said on the header line, since a container has no row.
- **A new project whose name is taken** meanwhile, in any case, or by one in the Trash, is saved as "Name 2", and that is said.
  A rename onto a taken name is refused: the old name goes back, and the rest of the change is saved.
  A name one project gives up is sent before the project that takes it.
- **Undo gives back only its own members** after a merge, as it does a habit's days (`TALLIES` in planner-store).
- **A refusal never holds up the rest.** Three in one phase end that phase, not the pass; they go to the back of the line.
  Only an unreachable server ends the pass.
- A create is behind "tried", not "landed": a write chained on it runs as soon as it is landed, refused or kept, so that a
  membership made with an item is on the disk with it. This closes step 2's gap.
- The server's side of the catch-up comparison (`serverBaseline`) now moves with container writes as with item writes.

Still refused offline: item types, restoring from the Trash, the first-run starter set, an AI proposal.
Known gaps: a container open in an editor is not held back from another device's change, as an item is. On the iPhone
containers and memberships are still last one in wins. A delete undone with no network shows again after a reload only once
the server has it (items too).
