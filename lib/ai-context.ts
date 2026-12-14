import { format } from 'date-fns'
import { getAllItemTypeNames, getItemTypeConfig, itemTypeName } from './item-registry'
import { isOpenLoopSuppressedOn, suppressionLabel, suppressionReason } from './active'
import { toDateStr } from './recurrence'
import { goalProgress, goalRolesByItem, nextMilestoneVisible } from './goals'
import type { AwayPeriod } from './away'
import type { Item, Project, Routine, Season, Goal } from './planner-types'
import { isSubtaskDone } from './subtasks'

/** Per cause, before the list collapses to a count. */
const MAX_PAUSED_TITLES = 5
/** Per section (braindump, coming up), before the rest collapses to a count. */
const MAX_LISTED = 40
/** How far ahead "Coming up" looks, in days after today. */
const COMING_UP_DAYS = 14

/**
 * Builds the Beacon chat context. Each item type contributes its own section
 * via the registry's `ai.renderContextSection` — the per-type presentations
 * (task: date-scoped with Overdue; habit: date-blind, streak-annotated) are
 * pinned there, byte-identical to the pre-unification builder.
 *
 * `focusItemId` (per-item threads) prepends a focused-item section; the base
 * output without it stays byte-identical — the pinned tests parse that shape.
 */
export function buildDsulContext(state: DsulContextState): string {
  const { head, beyond, tail } = contextSections(state)
  return [...head, ...beyond, ...tail].join('\n')
}

/**
 * The same context in two parts, for chat (AI step 3).
 *
 * `today` is what is on today and overdue, the habits and the user's own
 * types, the focused and @-named items, long-term goals, what is paused and
 * the project names: what the AI needs to answer about today without a
 * lookup. `beyond` is Coming up and the Braindump, the two lists that grow
 * with the planner. A model that can look things up is sent only `today` and
 * finds the rest with find_items (app/api/chat decides, since only the server
 * knows); every other answerer gets both. `beyond` is '' when both lists are
 * empty.
 */
export function buildDsulContextParts(state: DsulContextState): { today: string; beyond: string } {
  const { head, beyond, tail } = contextSections(state)
  return { today: [...head, ...tail].join('\n'), beyond: beyond.join('\n').trimEnd() }
}

export interface DsulContextState {
  items: Item[]
  projects: Project[]
  focusItemId?: string
  /** Optional: the five test call sites pass bare literals, and the store's value is nullable. */
  userTimezone?: string | null
  /** Live routines, so a routine's pause suppresses its members here too. */
  routines?: Routine[]
  /** Live seasons, same reason — a switched-off season hides its members here too. */
  seasons?: Season[]
  /** The user's trips, so what a trip holds is set aside here as on the grid. */
  away?: readonly AwayPeriod[]
  /**
   * Live goals. NOT for suppression — a goal hides nothing — but for the
   * opposite question: asked how something long-running is going, Beacon should
   * answer from progress and the next checkpoint rather than inferring from
   * item titles.
   */
  goals?: Goal[]
  /**
   * Items the message names with "@<title>" (lib/chat-mentions.ts), for this
   * turn only. Each gets the focused item's detail under its own heading;
   * absent or empty, the output is byte-identical to before.
   */
  mentionedItemIds?: string[]
  /**
   * What the agent holding the focused item and the user said to each other
   * (lib/agent-exchange.ts `exchangeContextLines`), so a box switched from the
   * agent to the model is not blind to the agent's findings. Absent or empty,
   * the output is byte-identical to before.
   */
  focusAgentLines?: string[]
}

/** The context's lines in three runs; buildDsulContext is head, beyond, tail. */
function contextSections(state: DsulContextState): { head: string[]; beyond: string[]; tail: string[] } {
  const today = new Date()
  // tz first: `todayStr` is compared against pause intervals that isPausedOn
  // resolves in the USER's zone, so deriving the day in the RUNTIME's zone
  // (which is all date-fns `format` can do) made the two disagree across a date
  // boundary — Beacon would answer differently from the grid and the braindump
  // beside it on the pause-start day. Every other surface passes
  // toDateStr(new Date(), tz); this one now does too.
  const tz = state.userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  const todayStr = toDateStr(today, tz)
  let lines: string[] = []

  lines.push('## dsul Context')
  // The day line from the same zoned day, so a server-built context (the
  // iPhone's chat, built in a UTC runtime) names the user's day, not the
  // runtime's. In a browser whose zone is the user's this is the old output.
  const [y, m, d] = todayStr.split('-').map(Number)
  lines.push(`Date: ${format(new Date(y, m - 1, d), 'EEEE, MMMM d yyyy')}`)
  lines.push('')

  if (state.focusItemId) {
    const focus = state.items.find((i) => i.id === state.focusItemId)
    if (focus) {
      lines.push('### Focused item')
      lines.push(
        'This conversation is about ONE item. Prioritize it; the rest of the ' +
          'context is background.'
      )
      lines.push(...itemDetail(focus, state, todayStr))
      lines.push('')
      if (state.focusAgentLines?.length) {
        lines.push('### Said between the user and the agent holding this item')
        lines.push(
          'The item was handed to an agent. This is what it and the user wrote on the item; ' +
            'the agent does not see this conversation.'
        )
        lines.push(...state.focusAgentLines)
        lines.push('')
      }
    }
  }

  // Items the user named with @ in this message: the same detail as a focused
  // item, so "move @Dentist to Monday" needs no lookup to find it.
  const mentioned = (state.mentionedItemIds ?? [])
    .filter((id) => id !== state.focusItemId)
    .map((id) => state.items.find((i) => i.id === id))
    .filter((i): i is Item => !!i)
  if (mentioned.length > 0) {
    lines.push('### Items named in this message')
    lines.push('The user picked these with @ just now; "@<title>" in their message means this item.')
    for (const item of mentioned) lines.push(...itemDetail(item, state, todayStr))
    lines.push('')
  }

  // Suppressed open loops are filtered HERE, before dispatch — one edit covers
  // task, habit and every hydrated custom type, and it keeps the byte-pinned
  // renderers pure (their output is unchanged for unchanged input).
  //
  // Note this is deliberately NOT applied to the focused-item lookup above:
  // opening a thread on a paused item is explicit intent, and filtering it
  // would leave Beacon unable to see the very item the thread is about — and
  // silently, since an unresolvable focus id just omits the section.
  const activation = {
    userTimezone: tz,
    routines: state.routines,
    seasons: state.seasons,
    away: state.away,
  }
  // Resolved ONCE and shared with the Paused section below, so the two can
  // never disagree about which items are hidden — the section's whole job is to
  // account for exactly what the sections above dropped.
  const suppressed = state.items.filter((i) => isOpenLoopSuppressedOn(i, todayStr, activation))
  const suppressedIds = new Set(suppressed.map((i) => i.id))

  for (const type of getAllItemTypeNames()) {
    lines.push(
      ...getItemTypeConfig(type).ai.renderContextSection(
        state.items.filter((i) => itemTypeName(i) === type && !suppressedIds.has(i.id)),
        { today, todayStr }
      )
    )
    lines.push('')
  }

  // --- Coming up, and the braindump ---
  //
  // The per-type sections above are TODAY's (and overdue): a task dated next
  // week, or one in the braindump with no date at all, appeared nowhere, so
  // asked about one by name the AI could only say it did not exist, or guess.
  // Tasks only, not subtasks, still open and not suppressed. Not custom types:
  // their own section above is date-blind and already lists every one, so
  // naming them here too would say each twice. Emitted only when non-empty,
  // like Paused below.
  const open = state.items.filter(
    (i): i is Extract<Item, { type: 'task' }> =>
      i.type === 'task' &&
      !('parentItemId' in i && i.parentItemId) &&
      i.status === 'pending' &&
      !suppressedIds.has(i.id)
  )
  const horizon = addDays(todayStr, COMING_UP_DAYS)
  const comingUp = open
    .filter((i) => i.isScheduled && !!i.startDate && i.startDate > todayStr && i.startDate <= horizon)
    .sort((a, b) => (a.startDate ?? '').localeCompare(b.startDate ?? ''))
  const braindump = open.filter((i) => !i.isScheduled && !i.timeBucket)
  const head = lines
  lines = []
  if (comingUp.length > 0) {
    lines.push(`### Coming up (next ${COMING_UP_DAYS} days)`)
    lines.push(...listed(comingUp, (i) => `${shortDate(i.startDate as string)}: ${i.title}${projectNote(i)}`))
    lines.push('')
  }
  if (braindump.length > 0) {
    lines.push('### Braindump')
    lines.push('Captured with no day yet. Not late, not owed; there when the user wants them.')
    lines.push(...listed(braindump, (i) => `${i.title}${projectNote(i)}`))
    lines.push('')
  }

  const beyond = lines
  lines = []

  // --- Goals ---
  //
  // ACTIVE goals only, and double-guarded on the RENDERED set the way Paused
  // is: a user whose only goals are achieved would otherwise get a heading over
  // nothing. Emitted only when there is something to say, so every byte-pinned
  // context test stays exact for inputs that have none.
  //
  // The lines are suppression-AWARE even though goals never suppress. An item
  // can sit in a goal and a paused season at once — that is the plan's own
  // headline example — and naming a suppressed milestone as "next" here would
  // recommend the exact work the ### Paused section three lines down forbids.
  // Two contradictory instructions in one prompt is worse than one fewer fact.
  if (state.goals && state.goals.length > 0) {
    const suppressedIds = new Set(suppressed.map((i) => i.id))
    const itemsById = new Map(state.items.map((i) => [i.id, i]))
    const active = state.goals.filter((g) => g.state === 'active')
    const goalLines: string[] = []
    for (const goal of active) {
      const { achieved, total } = goalProgress(goal, itemsById)
      const parts: string[] = [total > 0 ? `${achieved}/${total} milestones` : 'no milestones yet']
      // ADVANCE past a suppressed milestone rather than dropping the line.
      // Skipping the candidate and taking the next one is what the plan asks
      // for; dropping it left a goal reading "0/2 milestones" with no name for
      // either, and a future-dated second milestone appears in no other section
      // — so Beacon was told the goal exists and given nothing to say about it.
      const next = nextMilestoneVisible(goal, itemsById, suppressedIds)
      if (next) {
        const when = 'startDate' in next && next.startDate ? ` by ${next.startDate}` : ''
        parts.push(`next: ${next.title}${when}`)
      }
      if (goal.targetOn) parts.push(`target ${goal.targetOn}`)
      goalLines.push(`- ${goal.name} — ${parts.join(' · ')}`)
      // The WHY, indented under its goal. It is the one line the user wrote
      // about why any of this matters, and it is what lets an answer be about
      // the point rather than the schedule.
      if (goal.why) goalLines.push(`  why: ${goal.why}`)
    }
    if (goalLines.length > 0) {
      // NOT '### Goals'. A user may define a custom item TYPE whose plural is
      // "Goals" — the registry renders one section per hydrated type as
      // `### ${labelPlural}` — and two identical headings in one prompt, one
      // listing items and one listing containers, is worse than a longer name.
      lines.push('### Long-term goals')
      lines.push(
        'What the work is FOR. A goal hides nothing and is never overdue — do ' +
          'not treat a missed milestone as a failure or suggest abandoning one.'
      )
      lines.push(...goalLines)
      lines.push('')
    }
  }

  // --- Paused ---
  //
  // Filtering suppressed work out of the sections above is right — Beacon must
  // not plan around a habit the user put down for the summer. But silence has
  // its own failure mode: asked "what happened to my gym habit?", Beacon could
  // only answer from an absence, and the fluent thing to say about an absence
  // is that it was finished, dropped, or never existed. All three are wrong,
  // and the last two invite the repair (recreate it) that duplicates the row.
  //
  // So the work is named, with its cause, under a heading that says plainly it
  // is not a backlog. Emitted only when something IS suppressed, which keeps
  // the byte-pinned context tests exact for every input that has none.
  if (suppressed.length > 0) {
    const byCause = new Map<string, string[]>()
    for (const item of suppressed) {
      const reason = suppressionReason(item, todayStr, activation)
      if (!reason) continue
      const label = suppressionLabel(reason, { long: true })
      const titles = byCause.get(label)
      if (titles) titles.push(item.title)
      else byCause.set(label, [item.title])
    }
    if (byCause.size > 0) {
      lines.push('### Paused')
      lines.push(
        'Deliberately set aside — NOT overdue, not missed, and not on the lists ' +
          'above. Do not suggest these, schedule them, or count them as slipping. ' +
          'They come back on their own.'
      )
      for (const [label, titles] of byCause) {
        // Titles, not just a count: "3 items are away" cannot answer a question
        // about one of them by name, which is the question this section exists
        // for. Capped so a large season cannot crowd out the live list.
        const shown = titles.slice(0, MAX_PAUSED_TITLES).join(', ')
        const rest = titles.length - MAX_PAUSED_TITLES
        lines.push(`- ${label} (${titles.length}): ${shown}${rest > 0 ? `, +${rest} more` : ''}`)
      }
      lines.push('')
    }
  }

  // --- Projects ---
  lines.push('### Projects')
  if (state.projects.length === 0) {
    lines.push('No projects.')
  } else {
    lines.push(state.projects.map((p) => p.name).join(', '))
  }

  return { head, beyond, tail: lines }
}

function listed<T extends Item>(items: readonly T[], line: (i: T) => string): string[] {
  const out = items.slice(0, MAX_LISTED).map((i) => `- ${line(i)}`)
  if (items.length > MAX_LISTED) out.push(`- +${items.length - MAX_LISTED} more`)
  return out
}

function projectNote(i: Item): string {
  return i.project ? ` (Project: ${i.project})` : ''
}

/** yyyy-MM-dd plus `days`, as yyyy-MM-dd. Calendar arithmetic in UTC, so no zone shifts it. */
function addDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** yyyy-MM-dd → "Thu Jul 16". */
function shortDate(day: string): string {
  const d = new Date(`${day}T00:00:00Z`)
  if (Number.isNaN(d.getTime())) return day
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
}

/**
 * One item's detail lines: the focused item's, and each item a message names
 * with @. Byte-identical to what the focused-item section always printed.
 */
function itemDetail(focus: Item, state: { items: Item[]; goals?: Goal[] }, todayStr: string): string[] {
  const lines: string[] = []
  const config = getItemTypeConfig(itemTypeName(focus))
  const subtasks = state.items.filter((i) => i.type !== 'habit' && i.parentItemId === focus.id)
  lines.push(`- ${focus.title} [id: ${focus.id}] (${config.label}, status: ${focus.status})`)
  if (focus.type !== 'habit') {
    const parts: string[] = []
    if (focus.project) parts.push(`Project: ${focus.project}`)
    if (focus.startDate) parts.push(`Date: ${focus.startDate}`)
    if (focus.priority) parts.push(`Priority: ${focus.priority}`)
    if (focus.assignee) parts.push(`Assigned to: ${focus.assignee} (${focus.aiStatus ?? 'no status'})`)
    if (parts.length > 0) lines.push(`- ${parts.join(' · ')}`)
  }
  // Outside the non-habit branch on purpose: habits carry notes too (they
  // are in habitShape, and the panel renders the field for them), and a
  // per-item thread about a habit is exactly where that context is wanted.
  if (focus.notes) lines.push(`- Notes: ${focus.notes}`)
  // What this item is FOR, when it serves a goal. A per-item thread about
  // "HSK 3 exam" that does not know it is the next checkpoint of Learn
  // Chinese is missing the single most relevant fact about it — and the
  // base output is unchanged for every item that serves none, so the pinned
  // no-focus tests stay byte-exact.
  const roles = goalRolesByItem(state.goals ?? []).get(focus.id) ?? []
  if (roles.length > 0) {
    const said = roles
      .map((r) =>
        r.role === 'milestone'
          ? `a milestone of ${r.goalName}`
          : r.role === 'checkin'
            ? `the check-in for ${r.goalName}`
            : `part of ${r.goalName}`
      )
      .join(', ')
    lines.push(`- Serves: ${said}`)
  }
  if (subtasks.length > 0) {
    // A habit's steps start open every day: today's ticks, never a status.
    const perDay = config.subtasksPerDay
    lines.push(perDay ? '- Steps (done today marked x):' : '- Subtasks:')
    subtasks.forEach((s) =>
      lines.push(`  - [${isSubtaskDone(s, perDay, todayStr) ? 'x' : ' '}] ${s.title} [id: ${s.id}]`)
    )
  }
  return lines
}
