# Move one day of a habit or repeating task

Kirby, 2027-01-01. Thursday's gym can be done on Saturday, this week only.

## Decisions

- **Reschedule on a repeating item moves just that day**, tasks and habits alike. The Date
  field in the item's panel still moves a task's whole series.
- **The day it left says where it went**: a "Moved" line under Skipped, "Gym → Sat", with a key
  that puts it back. The row it landed on says "from Thu".

## The rule

- `items.moved_dates` (migration 095) maps an occurrence's ORIGINAL day to its new one. One
  write, `set_item_move`. `lib/recurrence.ts` folds it into what day something falls on, so
  reminders, pledges, streak cards and totals follow without knowing about it. A tick on the new
  day is a plain tick for that date.
- What a move may do is asked in one place, `lib/day-moves.ts` (Swift: `DayMoves.swift`): only an
  open occurrence, today or later; never onto a day the item already has, because one day holds
  one tick. So a daily item can only skip.
- A move the repeat has been edited out from under (its original day is no longer one, or its new
  day now is) says nothing anywhere. It is ignored, not deleted.
- The verbs ask `occurrenceToMove` in `lib/verb-gates.ts`. A paused item offers no move. A
  repeating task still in the braindump has no day to move, so there Reschedule sets its date.
- On the iPhone a move can wait offline past midnight. The write carries `madeOn`, and the server
  judges it by that day (up to 30 days back), or Thursday's move would be refused on Friday.

## Left for later

- Dragging a repeating row from one day to another in Week.
- An agent's "move this one" action.
