import DsulCore
import Foundation

// Calm Today (2026-12-15, mock C1 "Quiet rows"; handoffs/calm-today.md): the
// planner's side of the one quiet mark. Which row is next is DsulCore's
// `nextUpId`; this feeds it a layout's rows as drawn and answers each row's
// mark. Only today has a next: another day is a plan, not a queue.
extension SamplePlanner {
    /// The row next to do among `rows` (in the order the layout draws them)
    /// on `day`, or nil off today or when nothing is open.
    func nextUp(in rows: [SampleItem], on day: DayString, nowMin: Int) -> UUID? {
        guard day == today else { return nil }
        return nextUpId(rows.map { item in
            QuietRow(id: item.id, open: !isDone(item, on: day) && !isSkipped(item, on: day),
                     startMin: item.startMin, durationMin: item.durationMin)
        }, nowMin: nowMin)
    }

    /// A row's one mark: the next row's own length, else nothing.
    func quietMeta(_ item: SampleItem, next: UUID?) -> String? {
        guard item.id == next else { return nil }
        return quietLength(item.duration)
    }
}
