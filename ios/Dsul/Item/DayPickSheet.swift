import DsulCore
import SwiftUI

/// A day picked in one tap: its word and the day.
struct QuickDay: Identifiable, Hashable, Sendable {
    let word: String
    let day: DayString

    var id: String { word }
}

/// A day picker over the item sheet, for Reschedule's "Pick a date…" and for
/// Pause until. Nothing is written until the confirm button, which names the
/// day ("Move to Thu, Oct 8"): a stray tap on the calendar is not a write, and
/// the phone has no undo. Cancel or a swipe down leaves the item as it was.
///
/// Presented by the item sheet itself, not through the planner's sheet slot,
/// which holds the item sheet and would close it to open this.
///
/// Its earliest day can move while it is up (Pause until's, at midnight):
/// a day picked before then is brought up to it, so the button never names a
/// day the pause would refuse.
///
/// The calendar draws today's number in the tint, and the picked day as a
/// disc of the tint under a white number, so it tints itself the system blue
/// (`calendarTint`): in the sheet's lime the picked day was a faded 1.5:1
/// disc, and in the label colour today looked like every other day and, in
/// dark mode, a picked today was white on white. The Repeat sheet draws its
/// picked weekday keys and its picked day of the month in the same blue,
/// under white, so the two pickers look alike (`RepeatSheet`).
struct DayPickSheet: View {
    /// The title, the confirm button's verb before the day ("Move to",
    /// "Pause until"), and the note under the calendar, if any.
    let words: DayPickWords
    /// The first day that may be picked; nil for none.
    let earliest: DayString?
    /// The days a tap picks outright, over the calendar (Today, Tomorrow and
    /// Next week on Pick a day, as phone web's pick-day-sheet.tsx).
    let quick: [QuickDay]
    /// Why a day can't be picked ("Already has Gym"), said on the confirm button in
    /// place of the day; nil takes it.
    let refusal: (DayString) -> String?
    let onPick: (DayString) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var picked: Date
    /// A day went through: the sheet is on its way out, and what the pick left
    /// behind is no reason to refuse it.
    @State private var sent = false

    init(words: DayPickWords, initial: DayString, earliest: DayString?, quick: [QuickDay] = [],
         refusal: @escaping (DayString) -> String? = { _ in nil },
         onPick: @escaping (DayString) -> Void) {
        self.words = words
        self.earliest = earliest
        self.quick = quick
        self.refusal = refusal
        self.onPick = onPick
        let start = earliest.map { Swift.max(initial, $0) } ?? initial
        _picked = State(initialValue: start.localDate())
    }

    /// The calendar day picked, as the picker shows it (the device's calendar).
    private var pickedDay: DayString { DayString(date: picked) }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if !quick.isEmpty { quickKeys }
                    calendar
                        .datePickerStyle(.graphical)
                        .labelsHidden()
                    if let note = words.note {
                        Text(note)
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(.horizontal)
            }
            .onChange(of: earliest) { _, newEarliest in
                if let newEarliest, pickedDay < newEarliest {
                    picked = newEarliest.localDate()
                }
            }
            .safeAreaBar(edge: .bottom) {
                Button {
                    pick(pickedDay)
                } label: {
                    Text(reason(pickedDay) ?? words.confirmVerb + " " + formatTargetDay(pickedDay.description))
                        .font(.body.weight(.semibold))
                        .foregroundStyle(reason(pickedDay) == nil ? Color(.systemBackground) : Color.secondary)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 14)
                        .background(Capsule().fill(reason(pickedDay) == nil ? Color.primary : Color(.tertiarySystemFill)))
                        .contentShape(Capsule())
                }
                .disabled(reason(pickedDay) != nil)
                .buttonStyle(PressScaleStyle(scale: 0.97))
                .padding(.horizontal, 16)
                .padding(.bottom, 8)
            }
            .navigationTitle(words.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", role: .cancel) { dismiss() }
                        .tint(Color.primary)
                }
            }
        }
        .presentationDetents([.large])
    }

    private func reason(_ day: DayString) -> String? {
        return sent ? nil : refusal(day)
    }

    private func pick(_ day: DayString) {
        guard !sent else { return }
        sent = true
        onPick(day)
        dismiss()
    }

    private var quickKeys: some View {
        HStack(spacing: 8) {
            ForEach(quick) { key in
                Button {
                    pick(key.day)
                } label: {
                    Text(key.word)
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(reason(key.day) == nil ? Color.primary : Color.secondary.opacity(0.6))
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .background(RoundedRectangle(cornerRadius: 14, style: .continuous)
                            .fill(Color.primary.opacity(0.06)))
                        .contentShape(Rectangle())
                }
                .buttonStyle(PressScaleStyle(scale: 0.96))
                .disabled(reason(key.day) != nil)
                .accessibilityHint(reason(key.day) ?? formatTargetDay(key.day.description))
            }
        }
        .padding(.top, 4)
    }

    /// Not lime, not the label colour, and dark enough under a white number
    /// in both modes (about 4:1 light, 3.6:1 dark): the system's own blue,
    /// which the calendar uses untinted. The Repeat sheet's picked keys and
    /// day read it too.
    static var calendarTint: Color { Color(.systemBlue) }

    @ViewBuilder
    private var calendar: some View {
        if let earliest {
            DatePicker("Day", selection: $picked, in: earliest.localDate()..., displayedComponents: .date)
                .tint(Self.calendarTint)
        } else {
            DatePicker("Day", selection: $picked, displayedComponents: .date)
                .tint(Self.calendarTint)
        }
    }
}
