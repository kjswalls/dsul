import DsulCore
import SwiftUI
import UIKit

// The item sheet's chips that edit by menu, and the "+ Add property" seed at
// the end of the chip row: the web panel's priority, date, times, repeat,
// project, routine and season chips and its clearing-field seed
// (components/planner/item-dialog.tsx), whose picks write at once (the
// repeat's Monthly… and Custom days… open the Repeat sheet instead). Which
// chips edit, what the seed holds and every word here are ItemSheetModel's
// (`chipEditor`, `unsetProperties`, `priorityChoices`, `timesChoices`,
// `dateOptions`, `repeatChoices`, `projectChoices`, `routineChoices`,
// `seasonChoices`), so the hosted tests pin them; these only draw them.
//
// Each is the editable-chip style: the chip in its 44pt hit frame
// (`chipHit()`) as the menu's label, scaling when pressed (`PressScaleStyle`)
// rather than fading, and drawn in the label colour, never the lime tint. The
// menu tints in the label colour too, so its checkmarks aren't lime. To
// VoiceOver each is one element with its own label, set on the menu itself,
// which adds the button trait. The page binds VoiceOver's focus to each
// (`ItemDetail.chipControl` for the chips, `ItemDetail.chipRow` for Add
// property), so it can land there once a pick has changed the row.

/// The priority chip as a menu: None, Low, Medium and High, the current one
/// checked. A pick writes at once (`onPick`, nil for None); None takes the
/// chip away, and Priority goes back into Add property. Offered on a task, a
/// custom item and a subtask's page, never on a habit (the page asks
/// `chipEditor`).
struct PriorityChipMenu: View {
    let chip: SheetChip
    let item: SampleItem
    let onPick: (String?) -> Void

    var body: some View {
        Menu {
            Picker(ItemSheetModel.seedEntry(.priority),
                   selection: Binding(get: { item.priority }, set: { onPick($0) })) {
                ForEach(ItemSheetModel.priorityChoices) { choice in
                    Text(choice.word)
                        .tag(choice.raw)
                }
            }
            .pickerStyle(.inline)
        } label: {
            ChipView(chip: chip, editable: true)
                .chipHit()
        }
        .menuOrder(.fixed)
        .menuStyle(.button)
        .buttonStyle(PressScaleStyle())
        .tint(Color.primary)
        .accessibilityLabel(Text(chip.spoken))
        .accessibilityHint(Text(ItemSheetModel.chipHint(.priority) ?? ""))
    }
}

/// The date chip as a menu, the bar's Reschedule by another door (Q3 a):
/// Today, Tomorrow and Next week, each with its day under it ("Oct 2"), then
/// Pick a date…, which opens the sheet's day picker titled "Date" (`onPick`
/// with `.pick`). A pick moves the item at once, through `move`. Offered
/// exactly where the Reschedule verb is (the page asks `chipEditor`), so a
/// finished task's date chip, a habit's and a subtask's stay read-only. No
/// checkmark: the web's shortcuts have none, and the chip already says the
/// day. No "No date".
struct DateChipMenu: View {
    let chip: SheetChip
    /// `ItemSheetModel.dateOptions`, worked out by the page as it draws.
    let options: [DateOption]
    let onPick: (DateChoice) -> Void

    var body: some View {
        Menu {
            DateMenuItems(options: options, onPick: onPick)
        } label: {
            ChipView(chip: chip, editable: true)
                .chipHit()
        }
        .menuOrder(.fixed)
        .menuStyle(.button)
        .buttonStyle(PressScaleStyle())
        .tint(Color.primary)
        .accessibilityLabel(Text(chip.spoken))
        .accessibilityHint(Text(ItemSheetModel.chipHint(.date) ?? ""))
    }
}

/// The Date menu's entries, shared by the date chip and Add property's Date ▸:
/// each a button with its word, its day as a second line (a menu button's
/// second `Text` is its subtitle), and its symbol. VoiceOver reads the word
/// and the day ("Tomorrow, Oct 2").
struct DateMenuItems: View {
    let options: [DateOption]
    let onPick: (DateChoice) -> Void

    var body: some View {
        ForEach(options) { option in
            Button {
                onPick(option.choice)
            } label: {
                Label {
                    Text(option.word)
                    if let subtitle = option.subtitle {
                        Text(subtitle)
                    }
                } icon: {
                    Image(systemName: option.symbol)
                }
            }
        }
    }
}

/// A habit's times per day chip ("3×") as a menu: "1× a day" to "5× a day",
/// the current count checked, and a stored count above 5 on a row of its
/// own, checked, so the menu never hides what is stored. A pick writes at
/// once (`onPick`); 1× a day takes the chip away (part 1 shows the count only
/// above 1), and Times per day goes back into Add property. VoiceOver reads
/// each row as "3 times a day".
struct TimesChipMenu: View {
    let chip: SheetChip
    let item: SampleItem
    let onPick: (Int) -> Void

    var body: some View {
        Menu {
            Picker(ItemSheetModel.seedEntry(.timesPerDay),
                   selection: Binding(get: { item.timesPerDay ?? 1 }, set: { onPick($0) })) {
                ForEach(ItemSheetModel.timesChoices(stored: item.timesPerDay), id: \.self) { count in
                    Text(ItemSheetModel.timesWord(count))
                        .accessibilityLabel(Text(ItemSheetModel.timesSpoken(count)))
                        .tag(count)
                }
            }
            .pickerStyle(.inline)
        } label: {
            ChipView(chip: chip, editable: true)
                .chipHit()
        }
        .menuOrder(.fixed)
        .menuStyle(.button)
        .buttonStyle(PressScaleStyle())
        .tint(Color.primary)
        .accessibilityLabel(Text(chip.spoken))
        .accessibilityHint(Text(ItemSheetModel.chipHint(.timesPerDay) ?? ""))
    }
}

/// The repeat chip as a menu: the type's frequencies in the web's order and
/// words (`ItemSheetModel.repeatChoices`), the stored one checked. No repeat,
/// Daily, Weekdays and Weekends write at once (`onPick`); Monthly… and Custom
/// days… open the Repeat sheet (`ItemSheetModel.repeatPick`), the checked one
/// too, which leans on the Picker setting its selection again when the
/// checked row is picked (README, "Editing an item", check 13, names the
/// fallback if it doesn't). A habit has no No repeat, which would make it a
/// one-off; No repeat on a task takes the chip away, and Repeat goes back
/// into Add property. Never on a subtask (the page asks `chipEditor`).
///
/// The check stays on the stored frequency while a sheet is up: the
/// selection reads the item, never the pick. A stored frequency the type
/// doesn't list has a row of its own, so the selection always has a tag.
/// Picking the checked Daily changes nothing and sends nothing (the planner
/// drops an unmoved edit).
struct RepeatChipMenu: View {
    let chip: SheetChip
    let item: SampleItem
    /// The planner's caps for `item`: its frequencies, and the one a stored
    /// none reads as.
    let caps: ItemCaps
    let onPick: (String) -> Void

    var body: some View {
        Menu {
            Picker(ItemSheetModel.seedEntry(.repeats),
                   selection: Binding(get: { item.repeatFrequency ?? caps.defaultFrequency },
                                      set: { onPick($0) })) {
                ForEach(ItemSheetModel.repeatChoices(allowed: caps.allowedFrequencies,
                                                     stored: item.repeatFrequency)) { choice in
                    Text(choice.word)
                        .tag(choice.frequency)
                }
            }
            .pickerStyle(.inline)
        } label: {
            ChipView(chip: chip, editable: true)
                .chipHit()
        }
        .menuOrder(.fixed)
        .menuStyle(.button)
        .buttonStyle(PressScaleStyle())
        .tint(Color.primary)
        .accessibilityLabel(Text(chip.spoken))
        .accessibilityHint(Text(ItemSheetModel.chipHint(.repeats) ?? ""))
    }
}

/// The project chip as a menu: No project (never on a type whose container is
/// required), then, under a line, the user's projects, each with the phone's
/// dot, the current one checked by folded name (`ItemSheetModel.projectKey`),
/// so an item filed "work" has Work checked, and a name no project has checks
/// nothing. A pick writes at once (`onPick`, nil for No project), the checked
/// row included, which repairs a stale link as the web's bulk Move to project
/// does; the planner drops a pick that changes nothing. No project takes the
/// chip away, and Project goes back into Add property. Never on a subtask
/// (the page asks `chipEditor`).
///
/// Toggles, not a Picker: a Picker needs a row tagged for its selection,
/// which a text-only name has none of, and a Toggle's setter runs on every
/// tap, the checked row's too, which the relink needs. The setter ignores the
/// value it is handed: a pick always means "file it here". The web sets No
/// project apart by its muted tone; a menu row takes no tone, so a divider
/// does that, drawn only with projects under it.
struct ProjectChipMenu: View {
    let chip: SheetChip
    let item: SampleItem
    /// `ItemSheetModel.projectChoices`, worked out by the page as it draws.
    let choices: [ProjectChoice]
    /// `ItemSheetModel.offersNoProject` for the item's type.
    let offersNone: Bool
    /// A project's dot colour, by name (`SamplePlanner.projectAccent`): the
    /// chip's and every row's, so the two agree.
    let color: (String) -> Color
    let onPick: (ProjectChoice?) -> Void
    /// (Mobile overhaul phase 4) On an item's page, the menu leads with
    /// "Open <project>", which pushes the project's page (desktop's chip
    /// menu does the same, in place of a path line).
    var onOpen: (() -> Void)? = nil

    var body: some View {
        let current = ItemSheetModel.projectKey(item.project)
        Menu {
            if let onOpen {
                Button(ItemSheetModel.openWord(chip.text), systemImage: "arrow.up.forward.square") {
                    onOpen()
                }
                Divider()
            }
            if offersNone {
                Toggle(ItemSheetModel.noProject,
                       isOn: Binding(get: { current == nil }, set: { _ in onPick(nil) }))
                if !choices.isEmpty {
                    Divider()
                }
            }
            ForEach(choices) { choice in
                Toggle(isOn: Binding(get: { current == choice.key }, set: { _ in onPick(choice) })) {
                    Label {
                        Text(choice.name)
                    } icon: {
                        projectDot(color(choice.name))
                    }
                }
            }
        } label: {
            ChipView(chip: chip, dot: color(chip.text), editable: true)
                .chipHit()
        }
        .menuOrder(.fixed)
        .menuStyle(.button)
        .buttonStyle(PressScaleStyle())
        .tint(Color.primary)
        .accessibilityLabel(Text(chip.spoken))
        .accessibilityHint(Text(ItemSheetModel.chipHint(.project) ?? ""))
    }
}

/// A routine or season chip as a menu: one toggle per routine (or season),
/// in the planner's order, checked while the item is in it, which keeps the
/// menu open so several can change in one visit; then, under a line, one
/// Remove from row per membership, which writes and closes (the web's
/// `RemoveRows`, item-dialog.tsx). The toggle that would take the last
/// membership off closes the menu first, as Remove from does, and the chip
/// goes with it (`ItemSheetModel.toggleKeepsMenuOpen`). Each write is one
/// membership, sent at once through the planner's `collect`. Never on a
/// subtask (the page asks `chipEditor`).
///
/// A toggle's setter ignores the value it is handed. That value is the flip
/// of what the getter showed, and the getter's `member` is from when the menu
/// was built; if iOS doesn't redraw an open menu, a second tap on the same
/// row would send it again. So the page reads the membership at tap time
/// (`onToggle`, `ItemSheetModel.liveMember`) and sends its opposite. README
/// "Editing an item", check 13, confirms the menu stays open across toggles
/// and names the fallback if it doesn't: no dismiss behaviour, one toggle a
/// visit.
struct MembershipChipMenu: View {
    let chip: SheetChip
    /// `ItemSheetModel.routineChoices` or `seasonChoices`, worked out by the
    /// page as it draws.
    let choices: [MembershipChoice]
    /// A toggle: the page reads the membership live and sends its opposite.
    let onToggle: (MembershipChoice) -> Void
    /// A Remove from row: the page takes the item out.
    let onRemove: (MembershipChoice) -> Void
    /// (Mobile overhaul phase 4) On an item's page, the menu leads with
    /// "Open <name>" for each routine (or season) holding it.
    var onOpen: ((MembershipChoice) -> Void)? = nil

    var body: some View {
        let members = choices.filter(\.member)
        Menu {
            if let onOpen, !members.isEmpty {
                ForEach(members) { choice in
                    Button(ItemSheetModel.openWord(choice.name), systemImage: "arrow.up.forward.square") {
                        onOpen(choice)
                    }
                }
                Divider()
            }
            ForEach(choices) { choice in
                // `.enabled`, not `.automatic`, on the one that closes: it
                // must close whatever iOS does with a toggle by default.
                Toggle(choice.name, isOn: Binding(get: { choice.member }, set: { _ in onToggle(choice) }))
                    .menuActionDismissBehavior(
                        ItemSheetModel.toggleKeepsMenuOpen(choice, members: members.count) ? .disabled : .enabled)
            }
            // As the web's RemoveRows: the line and its rows only while the
            // item is in one.
            if !members.isEmpty {
                Divider()
                ForEach(members) { choice in
                    Button(ItemSheetModel.removeFromWord(choice.name), systemImage: "xmark") {
                        onRemove(choice)
                    }
                }
            }
        } label: {
            ChipView(chip: chip, editable: true)
                .chipHit()
        }
        .menuOrder(.fixed)
        .menuStyle(.button)
        .buttonStyle(PressScaleStyle())
        .tint(Color.primary)
        .accessibilityLabel(Text(chip.spoken))
        .accessibilityHint(Text(ItemSheetModel.chipHint(chip.kind) ?? ""))
    }
}

/// A project's dot in a menu row, in its own colour. A menu draws a row's
/// image as a template in the label colour, which would grey the dot, so the
/// image is drawn as is (`.alwaysOriginal`; README "Editing an item", check
/// 13, confirms it). It carries no label, so VoiceOver reads the row's name
/// alone.
@MainActor
private func projectDot(_ color: Color) -> Image {
    guard let circle = UIImage(systemName: "circle.fill") else { return Image(systemName: "circle.fill") }
    return Image(uiImage: circle.withTintColor(UIColor(color), renderingMode: .alwaysOriginal))
}

/// "+ Add property": the properties that are unset and editable (`kinds`,
/// `ItemSheetModel.unsetProperties`, in chip order). Adding one opens its
/// picker straight away (Kirby, 2026-09-24): a menu property is a submenu set
/// in one pick, listing only what would change it (Priority ▸ Low, Medium,
/// High; Date ▸ Today, Tomorrow, Next week, or Pick a date…, which opens the
/// day picker; Times per day ▸ 2× to 5× a day; Repeat ▸ Daily, Weekdays,
/// Weekends, or Monthly… and Custom days…, which open the Repeat sheet;
/// Project ▸ the user's projects, each with its dot; Routine ▸ and Season ▸
/// the user's routines and seasons), Time… opens the Time sheet (`onTime`),
/// and Remind… opens the Remind sheet with its wheel already on a time
/// (`onRemind`). Its plus carries "Add property" while the row has nothing
/// else (`label`), and is bare after the chips; VoiceOver always hears "Add
/// property". No chevron: the plus already says what it does.
struct AddPropertyMenu: View {
    let kinds: [SheetChip.Kind]
    /// `ItemSheetModel.seedLabel`: the words beside the plus, or nil.
    let label: String?
    /// `ItemSheetModel.dateOptions`, for Date ▸.
    let dates: [DateOption]
    /// `ItemSheetModel.repeatSeedChoices`, for Repeat ▸.
    let repeats: [RepeatChoice]
    /// `ItemSheetModel.projectChoices`, for Project ▸.
    let projects: [ProjectChoice]
    /// `ItemSheetModel.routineChoices` and `seasonChoices`, for Routine ▸ and
    /// Season ▸.
    let routines: [MembershipChoice]
    let seasons: [MembershipChoice]
    /// A project's dot colour, by name (`SamplePlanner.projectAccent`), as
    /// the project chip's menu draws it.
    let projectColor: (String) -> Color
    let onPriority: (String?) -> Void
    let onDate: (DateChoice) -> Void
    let onTime: () -> Void
    let onTimes: (Int) -> Void
    /// A Repeat ▸ pick's frequency (`ItemSheetModel.repeatPick` says what it
    /// does).
    let onRepeat: (String) -> Void
    let onRemind: () -> Void
    let onProject: (ProjectChoice) -> Void
    /// A Routine ▸ or Season ▸ pick: the page adds the item to it.
    let onJoin: (MembershipChoice) -> Void
    /// Notes, on a page whose item has none (the page draws no empty line
    /// for them); nil offers none.
    var onNotes: (() -> Void)? = nil

    var body: some View {
        Menu {
            if let onNotes {
                Button("Notes", systemImage: "text.alignleft", action: onNotes)
            }
            ForEach(kinds, id: \.self) { kind in
                entry(kind)
            }
        } label: {
            // A hidden line of text sets the capsule's height, so a bare plus
            // stands as tall as the chips beside it.
            ZStack {
                Text(verbatim: "A")
                    .hidden()
                HStack(spacing: 5) {
                    Image(systemName: "plus")
                        .foregroundStyle(.secondary)
                    if let label {
                        Text(label)
                    }
                }
            }
            .font(.subheadline)
            .foregroundStyle(Color.primary)
            .chipBackground()
            .chipHit()
        }
        .menuOrder(.fixed)
        .menuStyle(.button)
        .buttonStyle(PressScaleStyle())
        .tint(Color.primary)
        .accessibilityLabel(Text(ItemSheetModel.seedSpoken))
    }

    /// One property's entry: a submenu for a menu property, a button for the
    /// time and the reminder, each of which opens its sheet. Repeat ▸ has no
    /// checkmark, since nothing repeats yet, and Project ▸ neither, nor a No
    /// project, since nothing is filed yet: one pick files the item and
    /// closes. Routine ▸ and Season ▸ likewise, since the item is in none
    /// yet: one pick adds it and closes, and the chip it leaves is where more
    /// can change.
    @ViewBuilder
    private func entry(_ kind: SheetChip.Kind) -> some View {
        switch kind {
        case .priority:
            Menu(ItemSheetModel.seedEntry(.priority), systemImage: ItemSheetModel.seedSymbol(.priority)) {
                ForEach(ItemSheetModel.priorityChoices.dropFirst()) { choice in
                    Button(choice.word) { onPriority(choice.raw) }
                }
            }
        case .date:
            Menu(ItemSheetModel.seedEntry(.date), systemImage: ItemSheetModel.seedSymbol(.date)) {
                DateMenuItems(options: dates, onPick: onDate)
            }
        case .time:
            Button(ItemSheetModel.seedEntry(.time), systemImage: ItemSheetModel.seedSymbol(.time)) {
                onTime()
            }
        case .timesPerDay:
            Menu(ItemSheetModel.seedEntry(.timesPerDay), systemImage: ItemSheetModel.seedSymbol(.timesPerDay)) {
                ForEach(2...EditLimits.timesPerDayMax, id: \.self) { count in
                    Button {
                        onTimes(count)
                    } label: {
                        Text(ItemSheetModel.timesWord(count))
                            .accessibilityLabel(Text(ItemSheetModel.timesSpoken(count)))
                    }
                }
            }
        case .repeats:
            Menu(ItemSheetModel.seedEntry(.repeats), systemImage: ItemSheetModel.seedSymbol(.repeats)) {
                ForEach(repeats) { choice in
                    Button(choice.word) { onRepeat(choice.frequency) }
                }
            }
        case .reminder:
            Button(ItemSheetModel.seedEntry(.reminder), systemImage: ItemSheetModel.seedSymbol(.reminder)) {
                onRemind()
            }
        case .project:
            Menu(ItemSheetModel.seedEntry(.project), systemImage: ItemSheetModel.seedSymbol(.project)) {
                ForEach(projects) { choice in
                    Button {
                        onProject(choice)
                    } label: {
                        Label {
                            Text(choice.name)
                        } icon: {
                            projectDot(projectColor(choice.name))
                        }
                    }
                }
            }
        case .routine, .season:
            Menu(ItemSheetModel.seedEntry(kind), systemImage: ItemSheetModel.seedSymbol(kind)) {
                ForEach(kind == .routine ? routines : seasons) { choice in
                    Button(choice.name) { onJoin(choice) }
                }
            }
        }
    }
}
