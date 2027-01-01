import SwiftUI
import DsulCore

/// The vacation palm on Today's title line (phone web's `DayMessages` key in
/// the title row, components/notices/day-messages.tsx; Kirby 2026-12-31): a
/// quiet glyph while a trip is on or coming up, and on tap a small card under
/// the line with the trip's one sentence (components/views/away-notice.tsx's
/// `useAwayLine`) and, while away, "I'm back".
///
/// The web's third state (welcome back, habits easing in) is not ported: the
/// easing wave isn't in DsulCore yet.
struct AwayKey: View {
    @Environment(SamplePlanner.self) private var planner
    @State private var open = false

    var body: some View {
        if let line = AwayLine(planner: planner) {
            Button { open = true } label: {
                Image(systemName: "beach.umbrella")
                    .font(.system(size: 14, weight: .regular))
                    .foregroundStyle(Color.secondary)
                    .frame(width: 32, height: ShellMetrics.keySize)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(Text("1 note about this day"))
            .popover(isPresented: $open, attachmentAnchor: .rect(.bounds), arrowEdge: .top) {
                HStack(spacing: 6) {
                    Image(systemName: "beach.umbrella").font(.caption)
                    Text(line.text).lineLimit(1).truncationMode(.tail)
                    if line.away {
                        Text("·")
                        Button("I’m back") {
                            open = false
                            Task { _ = await planner.endVacation() }
                        }
                        .fontWeight(.medium)
                        .foregroundStyle(Color.primary)
                    }
                }
                .font(.footnote)
                .foregroundStyle(Color.secondary)
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .presentationCompactAdaptation(.popover)
            }
        }
    }
}

/// The trip's sentence (away-notice.tsx `useAwayLine`, away and upcoming).
struct AwayLine {
    let text: String
    let away: Bool

    @MainActor
    init?(planner: SamplePlanner) {
        let today = planner.today
        if let now = currentAway(planner.awayPeriods, today: today) {
            let running = planner.items.filter {
                isDayBound($0) && $0.status != "cancelled" && isKeptOn($0, now, routines: planner.routines)
            }.count
            // Kirby's words (2027-01-01): "On vacation · 5 items not paused".
            let head = now.endsOn.flatMap { DayString($0) }.map { "On vacation until \(Self.day($0))" } ?? "On vacation"
            let kept = running == 1 ? "1 item not paused" : "\(running) items not paused"
            text = running > 0 ? "\(head) · \(kept)" : head
            away = true
        } else if let next = upcomingAway(planner.awayPeriods, today: today), let first = DayString(next.startsOn) {
            text = "Vacation from \(Self.day(first))"
            away = false
        } else {
            return nil
        }
    }

    /// lib/away-dates.ts `formatAwayDay`: "Tue, Oct 20".
    static func day(_ day: DayString) -> String {
        day.localDate().formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())
    }
}
