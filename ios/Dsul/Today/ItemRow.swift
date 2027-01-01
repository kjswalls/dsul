import DsulCore
import SwiftUI

/// One item row, shared by every Today layout. Since calm Today (2026-12-15,
/// mock C1 "Quiet rows") a row is its box and its title (struck through when
/// done), and at most one quiet mono mark after it (`meta`: the next row's
/// length). No time, no step dashes, no flame and no dot: the item's page has
/// them, and VoiceOver still hears the time, the steps and the streak (with
/// Streaks off, no "streak N", as the web's row hides it,
/// components/primitives/task-row.tsx `streaksOn`). A skipped occurrence is a
/// strip instead, with no box to tick, where a layout has no Skipped line.
///
/// Two buttons side by side: the circle ticks, the rest of the row opens the
/// item's sheet. The circle's hit area is 44pt square though it draws at 22, so
/// a near miss still ticks instead of opening. To VoiceOver the row is ONE
/// element whose activation opens the sheet, with the tick as a named action.
struct ItemRow: View {
    var item: SampleItem
    var done: Bool
    /// Skipped on the day: a tick on it is refused (lib/item-toggle.ts), so
    /// it gets no checkbox, only a way into the sheet (where Unskip is).
    var skipped: Bool = false
    /// "Now ·" in front of the time while the block is running, in ink with
    /// a lime dot. Week passes it on today's rows only.
    var isNow: Bool = false
    /// The Streaks extension is on: a habit shows its flame and count.
    var streaksEnabled: Bool = true
    /// A habit's steps ticked on the row's day, and how many there are
    /// (`SamplePlanner.stepProgress`): "2/4" and a dash a step. Nil draws
    /// nothing.
    var steps: StepCount? = nil
    /// (Calm Today) The one quiet mark after the title, or nil: the next
    /// row's length (`quietLength`). Time, steps and streak are spoken but no
    /// longer drawn.
    var meta: String? = nil
    /// The day a repeating item's turn came from, when it was moved here: "Fri"
    /// (`SamplePlanner.cameFrom`), said as "from Fri" after the title.
    var cameFrom: String? = nil
    var onToggle: () -> Void
    var onOpen: () -> Void

    private var actionName: String { done ? "Mark not done" : "Mark done" }

    /// The title's own padding above and below: a 15pt line (about 20pt) plus
    /// 5 each way is the box's 30pt, so every line of title sits the same
    /// distance from the rows around it.
    static let titlePad: CGFloat = 5

    var body: some View {
        if skipped {
            skippedStrip
        } else {
            row
        }
    }

    /// Where the box would be, a skip mark; the title dimmed; "Skipped". The
    /// whole strip opens the sheet: it is the only way to Unskip.
    private var skippedStrip: some View {
        Button(action: onOpen) {
            HStack(spacing: 12) {
                Image(systemName: "forward.end")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .frame(width: 30, height: 30)
                Text(item.title)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
                Spacer(minLength: 8)
                Text("Skipped")
                    .rowMetaFont()
            }
            .padding(.vertical, 1)
            .padding(.trailing, 8)
            .background(Capsule().fill(Color(.tertiarySystemFill)))
            // Drawn 32pt tall, hit over 44pt: the overhang grows the hit
            // shape and leaves the layout alone.
            .padding(.vertical, 6)
            .contentShape(Capsule())
            .padding(.vertical, -6)
        }
        .buttonStyle(PressScaleStyle(scale: 0.98))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text("\(item.title), skipped"))
        .accessibilityAddTraits(.isButton)
        .accessibilityHint("Opens details")
        .accessibilityAction { onOpen() }
    }

    private var row: some View {
        // Top-aligned, and the title padded to the box's 30pt: a one-line row
        // and a wrapped one both keep the same gap to the rows around them
        // (calm Today), and the box sits on the first line.
        HStack(alignment: .top, spacing: 12) {
            // Laid out as the 30pt circle always was (22pt plus 4pt each
            // side), with the 44pt square overhanging it by 7pt all round, so
            // the column, the strip's skip mark and the row height stay put.
            Button(action: onToggle) {
                TickBox(done: done, habit: item.isHabit)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(PressScaleStyle())
            .padding(-7)

            Button(action: onOpen) {
                HStack(alignment: .firstTextBaseline, spacing: 12) {
                    // Snug rows: 14pt text (S1, the size audit).
                    Text(item.title)
                        .rowTitleFont()
                        .strikethrough(done)
                        .foregroundStyle(done ? Color.secondary : Color.primary)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, alignment: .leading)

                    if let cameFrom {
                        Text("from " + cameFrom)
                            .rowMetaFont()
                            .fixedSize()
                    }
                    // (Calm Today) One quiet mark at most: the next row's
                    // length, or a folded routine's "0 of 4". No time, no
                    // dashes, no flame: the item's page has them.
                    if let meta {
                        Text(meta)
                            .rowMetaFont()
                            .fixedSize()
                    }
                }
                .padding(.vertical, ItemRow.titlePad)
                // The hit shape overhangs the label to the list row's full
                // height, as the box's does, so the row's height and its
                // press fill stay put.
                .padding(.vertical, 7)
                .contentShape(Rectangle())
                .padding(.vertical, -7)
            }
            .buttonStyle(RowPressStyle())
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(PlannerFormat.rowLabel(item, isNow: isNow, streaksEnabled: streaksEnabled,
                                                                 steps: steps)
            + (cameFrom.map { ", moved from " + $0 } ?? "")))
        .accessibilityValue(Text(done ? "Done" : ""))
        .accessibilityAddTraits(.isButton)
        .accessibilityHint("Opens details")
        .accessibilityAction { onOpen() }
        .accessibilityAction(named: Text(actionName), onToggle)
        .accessibilityInputLabels([Text(item.title)])
    }
}

/// The item checkbox, drawn as the web's (components/primitives/item-check.tsx
/// and the `--check-*` tokens in app/globals.css): a rounded square that, when
/// done, lifts off the page as a small card with a fine lime tick. Light is
/// white paper over a soft shadow; dark is a lighter graphite tile, lit on its
/// top edge, over a deep shadow. Open, it is a ring box, as the desktop's
/// (components/primitives/task-row.tsx): a fine ring in the muted ink on the
/// surface's face, the same for a task and a habit (mobile overhaul spec:
/// checkboxes match desktop). The box is 90% of `diameter`, so it sits at the
/// weight the old circle did; the caller gives it its hit area.
struct TickBox: View {
    var done: Bool
    /// Kept for its callers; the desktop draws a habit's box as a task's.
    var habit: Bool
    var diameter: CGFloat = 22

    @Environment(\.colorScheme) private var scheme

    // oklch(0.42 0.008 286): dark mode's `--check-fill`.
    private static let tile = Color(red: 76 / 255, green: 76 / 255, blue: 81 / 255)

    var body: some View {
        let side = diameter * 0.9
        let unit = side / 16
        let dark = scheme == .dark
        let shape = RoundedRectangle(cornerRadius: side * 5 / 16, style: .continuous)
        ZStack {
            if done {
                shape
                    .fill(dark ? Self.tile : Color.white)
                    .shadow(color: .black.opacity(dark ? 0.6 : 0.14),
                            radius: (dark ? 2 : 0.5) * unit, y: (dark ? 1.5 : 0.5) * unit)
                    .shadow(color: .black.opacity(dark ? 0 : 0.2), radius: 1.5 * unit, y: unit)
                    .overlay {
                        if dark {
                            // The lit top edge.
                            shape.strokeBorder(
                                LinearGradient(colors: [.white.opacity(0.12), .clear],
                                               startPoint: .top, endPoint: UnitPoint(x: 0.5, y: 0.15)),
                                lineWidth: unit)
                        }
                    }
                ItemTickShape()
                    .stroke(Color.accentColor,
                            style: StrokeStyle(lineWidth: unit * (dark ? 1.3 : 1.6),
                                               lineCap: .round, lineJoin: .round))
            } else {
                // The desktop's open box (task-row.tsx): the surface's own
                // face with a fine ring in the muted ink at 45%, the same for
                // a task and a habit.
                shape.fill(ShellColors.face)
                shape.strokeBorder(Color.primary.opacity(dark ? 0.34 : 0.28), lineWidth: 1.25 * unit)
            }
        }
        .frame(width: side, height: side)
        .frame(width: diameter, height: diameter)
    }
}

/// The web's tick, `M4.3 8.4 7 11.1 12 5.4` on a 16-unit box.
struct ItemTickShape: Shape {
    func path(in rect: CGRect) -> Path {
        let u = rect.width / 16
        var p = Path()
        p.move(to: CGPoint(x: rect.minX + 4.3 * u, y: rect.minY + 8.4 * u))
        p.addLine(to: CGPoint(x: rect.minX + 7 * u, y: rect.minY + 11.1 * u))
        p.addLine(to: CGPoint(x: rect.minX + 12 * u, y: rect.minY + 5.4 * u))
        return p
    }
}

/// A habit's steps on a day: how many are ticked, and how many there are.
struct StepCount: Equatable {
    var done: Int
    var total: Int
}

/// A flame and the stored streak. Lit once today is done.
struct StreakLabel: View {
    var streak: Int
    var lit: Bool

    var body: some View {
        HStack(spacing: 3) {
            Image(systemName: "flame.fill")
                .foregroundStyle(lit ? Color.orange : Color.secondary)
            Text("\(streak)")
                .foregroundStyle(.secondary)
        }
        .font(.footnote.monospacedDigit())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Streak \(streak)")
    }
}

/// A press that shrinks the label a little and never fades it. A lime mark
/// (a done tick, "Now") must not dim through opacity, which `.plain` does on
/// every press.
struct PressScaleStyle: ButtonStyle {
    var scale: CGFloat = 0.9

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? scale : 1)
            .animation(.snappy(duration: 0.15), value: configuration.isPressed)
    }
}

/// A row's press: a soft fill behind the label, which itself never fades.
/// The fill reaches `verticalBleed` past the label above and below; a label
/// already as tall as its row takes 0, so the fill stays in the row.
struct RowPressStyle: ButtonStyle {
    var verticalBleed: CGFloat = 3

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background {
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .fill(Color(.systemFill))
                    .padding(.horizontal, -6)
                    .padding(.vertical, -verticalBleed)
                    .opacity(configuration.isPressed ? 1 : 0)
            }
    }
}

extension PlannerFormat {
    /// A row's time as VoiceOver should say it: "3 PM", "3:30 PM", or a
    /// range for a block of an hour or more, "9 to 11 AM" ("11 AM to 1 PM"
    /// across noon). Nil when untimed. The words of `rowTime`, spelled out.
    static func spokenRowTime(startMin: Int?, durationMin: Int) -> String? {
        guard let start = startMin else { return nil }
        guard durationMin >= 60 else { return clock(start) }
        let end = start + durationMin
        let sameHalf = ((start / 60) % 24 < 12) == ((end / 60) % 24 < 12)
        return clock(start, meridiem: !sameHalf) + " to " + clock(end)
    }

    /// The row as one VoiceOver label: "Draft Q4 roadmap, 9 to 11 AM", with
    /// a habit's "2 of 4 steps done", "now" while the block runs and a
    /// habit's "streak 41", unless Streaks
    /// is off (`streaksEnabled`), which hides the streak the row draws too.
    /// Done is the element's value, not part of this.
    static func rowLabel(_ item: SampleItem, isNow: Bool, streaksEnabled: Bool = true,
                         steps: StepCount? = nil) -> String {
        var parts = [item.title]
        if let steps {
            parts.append("\(steps.done) of \(steps.total) steps done")
        }
        if let time = spokenRowTime(startMin: item.startMin, durationMin: item.durationMin) {
            parts.append(isNow ? "now, \(time)" : time)
        }
        if item.isHabit && streaksEnabled {
            parts.append("streak \(item.streak ?? 0)")
        }
        return parts.joined(separator: ", ")
    }
}
