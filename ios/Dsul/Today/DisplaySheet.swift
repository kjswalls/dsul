import DsulCore
import SwiftUI

/// Today's Display (phone web's sentence sheet, components/primitives/
/// display-sheet.tsx; Kirby's pick 2026-12-27, brought to the iPhone
/// 2026-12-28): the settings said as one sentence, "Group by project in
/// default order. Show everything, with any priority, from any project.",
/// each underlined word a menu of its own, over switches for what else
/// shows. It is short on purpose: the day shows behind it and changes as you
/// choose, so nothing here closes it but its X or a pull down. A set word is
/// underlined in lime, as on the web. The words open the system's own menus
/// (kept native on purpose, ios-app.md "Phone web parity").
struct DisplaySheet: View {
    /// The layout on screen: grouping and order reach the List alone.
    var layout: TodayLayout

    @Environment(SamplePlanner.self) private var planner
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        @Bindable var planner = planner
        let prefs = planner.display
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                sentence(prefs, display: $planner.display)
                    .padding(.horizontal, 6)
                if layout != .list {
                    Text("Grouping and order shape the List.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .padding(.horizontal, 6)
                        .padding(.top, 4)
                }
                heading("Also show")
                HStack(spacing: 8) {
                    DisplaySwitch(label: "Finished", on: !prefs.hideFinished) {
                        planner.display.hideFinished.toggle()
                    }
                    DisplaySwitch(label: "Skipped", on: prefs.showSkipped) {
                        planner.display.showSkipped.toggle()
                    }
                    DisplaySwitch(label: "Paused", on: prefs.showPaused) {
                        planner.display.showPaused.toggle()
                    }
                }
                heading("Fold into one row")
                HStack(spacing: 8) {
                    DisplaySwitch(label: "Routines", on: prefs.foldRoutines) {
                        planner.display.foldRoutines.toggle()
                    }
                    Color.clear.frame(maxWidth: .infinity, maxHeight: 1)
                }
            }
            .padding(.horizontal, ShellMetrics.bottomRowInset)
            .padding(.top, 4)
            .padding(.bottom, 32)
        }
        .scrollIndicators(.hidden)
        .scrollBounceBehavior(.basedOnSize)
        .safeAreaBar(edge: .top) { bar(prefs) }
        .background(ShellColors.sheetGround.ignoresSafeArea())
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.hidden)
    }

    /// "Display" on the left, Reset beside the X on the right (it shows
    /// only while something is set, as the web's does).
    private func bar(_ prefs: DisplayPrefs) -> some View {
        HStack(spacing: 4) {
            Text("Display")
                .font(.headline)
                .accessibilityAddTraits(.isHeader)
            Spacer()
            if prefs.activeCount > 0 {
                Button("Reset") {
                    withAnimation(.snappy) { planner.display.reset() }
                }
                .font(.body.weight(.medium))
                .tint(Color.primary)
                .padding(.horizontal, 6)
            }
            Button { dismiss() } label: { QuietKeyLabel(systemName: "xmark") }
                .buttonStyle(PressScaleStyle(scale: 0.94))
                .padding(.trailing, -QuietKeyLabel.inset)
                .accessibilityLabel("Close")
        }
        .frame(height: QuietKeyLabel.tapSize)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .padding(.horizontal, ShellMetrics.bottomRowInset + 6)
        .padding(.top, ShellMetrics.bottomRowInset - QuietKeyLabel.inset)
        .padding(.bottom, 6)
    }

    private func heading(_ text: String) -> some View {
        Text(text)
            .font(.footnote.weight(.medium))
            .foregroundStyle(.secondary)
            .padding(.horizontal, 6)
            .padding(.top, 18)
            .padding(.bottom, 8)
    }

    /// The sentence: plain words and menu words in one wrapping flow, the
    /// comma or full stop held to its word so no line starts with one.
    private func sentence(_ prefs: DisplayPrefs, display: Binding<DisplayPrefs>) -> some View {
        let noProject = ContainerWords.noProject
        return WordFlow(spacing: 6, lineSpacing: 2) {
            plain("Group by")
            DisplayWord(phrase: prefs.group.phrase, isSet: prefs.group != .project, label: "Grouping") {
                Picker("Grouping", selection: display.group) {
                    ForEach(DisplayGroup.allCases, id: \.self) { Text($0.label).tag($0) }
                }
                .pickerStyle(.inline)
            }
            plain("in")
            DisplayWord(phrase: prefs.sort.phrase, after: " order.", isSet: prefs.sort != .default,
                        label: "Ordering") {
                Picker("Ordering", selection: display.sort) {
                    ForEach(DisplaySort.allCases, id: \.self) { Text($0.label).tag($0) }
                }
                .pickerStyle(.inline)
            }
            plain("Show")
            DisplayWord(phrase: prefs.type.phrase, after: ",", isSet: prefs.type != .all, label: "Type") {
                Picker("Type", selection: display.type) {
                    ForEach(DisplayType.allCases, id: \.self) { Text($0.label).tag($0) }
                }
                .pickerStyle(.inline)
            }
            plain("with")
            DisplayWord(phrase: prefs.priorityPhrase, after: ",", isSet: !prefs.priorities.isEmpty,
                        label: "Priority", keepsOpen: true) {
                Section("Habits carry no priority, so they are unaffected.") {
                    ForEach(DisplayPriority.allCases, id: \.self) { value in
                        Toggle(value.label, isOn: Binding(
                            get: { planner.display.priorities.contains(value) },
                            set: { _ in planner.display.togglePriority(value) }))
                    }
                }
            }
            plain("from")
            DisplayWord(phrase: prefs.projectPhrase(noProjectLabel: noProject), after: ".",
                        isSet: !prefs.projects.isEmpty, label: "Project", keepsOpen: true) {
                ForEach(planner.projects, id: \.self) { name in
                    Toggle(name, isOn: Binding(
                        get: { planner.display.hasProject(name) },
                        set: { _ in planner.display.toggleProject(name) }))
                }
                Divider()
                Toggle(noProject, isOn: Binding(
                    get: { planner.display.hasProject(nil) },
                    set: { _ in planner.display.toggleProject(nil) }))
            }
        }
        .font(.system(size: 23, weight: .medium))
        .tracking(-0.3)
        .foregroundStyle(.secondary)
        .accessibilityElement(children: .contain)
    }

    /// Plain words, one view each so the flow can break between them.
    @ViewBuilder
    private func plain(_ words: String) -> some View {
        ForEach(words.split(separator: " ").map(String.init), id: \.self) { word in
            Text(word).accessibilityHidden(true)
        }
    }
}

/// One of the sentence's words: bold, underlined (lime while set, its own
/// stroke at full strength), and a menu of its values. A multiple choice
/// menu stays open while its rows are ticked; a single choice folds.
private struct DisplayWord<Items: View>: View {
    var phrase: String
    var after = ""
    var isSet: Bool
    var label: String
    /// Ticking a value leaves the menu up (the multiple choice ones).
    var keepsOpen = false
    @ViewBuilder var items: Items

    var body: some View {
        Menu {
            items
        } label: {
            HStack(spacing: 0) {
                Text(phrase)
                    .fontWeight(.semibold)
                    .foregroundStyle(Color.primary)
                    .overlay(alignment: .bottom) {
                        Rectangle()
                            .fill(isSet ? Color.accentColor : Color.primary.opacity(0.25))
                            .frame(height: isSet ? 3 : 1.5)
                            .offset(y: 4)
                    }
                Text(after)
                    .foregroundStyle(.secondary)
            }
            .lineLimit(1)
            .padding(.vertical, 4)
            .contentShape(Rectangle())
        }
        // The label is never tinted: the lime is the underline's alone.
        .tint(Color.primary)
        .menuActionDismissBehavior(keepsOpen ? .disabled : .automatic)
        .accessibilityLabel(Text("\(label): \(phrase)"))
    }
}

/// A switch under the sentence, lit when you see it, whichever way it is
/// stored (Finished is the web's Hide finished, flipped).
private struct DisplaySwitch: View {
    var label: String
    var on: Bool
    var action: () -> Void

    var body: some View {
        Button {
            withAnimation(.snappy) { action() }
        } label: {
            HStack(spacing: 6) {
                if on {
                    Image(systemName: "checkmark")
                        .font(.footnote.weight(.bold))
                        .transition(.scale.combined(with: .opacity))
                }
                Text(label)
                    .lineLimit(1)
            }
            .font(.subheadline.weight(on ? .medium : .regular))
            .foregroundStyle(on ? Color.primary : Color.secondary)
            .frame(maxWidth: .infinity, minHeight: 44)
            .background {
                let shape = RoundedRectangle(cornerRadius: 15, style: .continuous)
                if on {
                    shape.fill(ShellColors.face)
                } else {
                    shape.strokeBorder(ShellColors.hairline, lineWidth: 1)
                }
            }
            .contentShape(RoundedRectangle(cornerRadius: 15, style: .continuous))
        }
        .buttonStyle(PressScaleStyle())
        .accessibilityAddTraits(.isToggle)
        .accessibilityValue(Text(on ? "On" : "Off"))
    }
}

/// Words laid out left to right, wrapping to a new line when the next one
/// doesn't fit, each line on its words' centres.
struct WordFlow: Layout {
    var spacing: CGFloat
    var lineSpacing: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let lines = arrange(width: proposal.width ?? .infinity, subviews: subviews)
        let width = lines.map(\.width).max() ?? 0
        let height = lines.map(\.height).reduce(0, +) + lineSpacing * CGFloat(max(lines.count - 1, 0))
        return CGSize(width: proposal.width ?? width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for line in arrange(width: bounds.width, subviews: subviews) {
            var x = bounds.minX
            for index in line.indices {
                let size = subviews[index].sizeThatFits(.unspecified)
                subviews[index].place(at: CGPoint(x: x, y: y + line.height / 2), anchor: .leading,
                                      proposal: ProposedViewSize(width: min(size.width, bounds.width),
                                                                 height: size.height))
                x += min(size.width, bounds.width) + spacing
            }
            y += line.height + lineSpacing
        }
    }

    private struct Line {
        var indices: [Int] = []
        var width: CGFloat = 0
        var height: CGFloat = 0
    }

    private func arrange(width: CGFloat, subviews: Subviews) -> [Line] {
        var lines: [Line] = []
        var line = Line()
        for index in subviews.indices {
            let size = subviews[index].sizeThatFits(.unspecified)
            let w = min(size.width, width)
            let needed = line.indices.isEmpty ? w : line.width + spacing + w
            if needed > width && !line.indices.isEmpty {
                lines.append(line)
                line = Line()
            }
            line.width = line.indices.isEmpty ? w : line.width + spacing + w
            line.height = max(line.height, size.height)
            line.indices.append(index)
        }
        if !line.indices.isEmpty { lines.append(line) }
        return lines
    }
}

/// Display's key on Today's top line: a bare sliders icon, with a lime
/// square on its corner while anything is set (phone web's `display-lit`),
/// at full strength.
struct DisplayKey: View {
    var isLit: Bool
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            FrostKeyLabel {
                Image(systemName: "slider.horizontal.3")
                    .font(.system(size: 17, weight: .medium))
                    .foregroundStyle(Color.primary)
                    .overlay(alignment: .topTrailing) {
                        if isLit {
                            Rectangle()
                                .fill(Color.accentColor)
                                .frame(width: 5, height: 5)
                                .offset(x: 3, y: -3)
                        }
                    }
            }
        }
        .buttonStyle(PressScaleStyle(scale: 0.94))
        .accessibilityShowsLargeContentViewer {
            Label("Display", systemImage: "slider.horizontal.3")
        }
        .accessibilityLabel("Display")
        .accessibilityValue(Text(isLit ? "Settings changed" : ""))
        .accessibilityHint("Grouping, order and what shows")
    }
}

/// What Display has set, as chips under Today's top line while anything is
/// (phone web's display-chips.tsx, C1): a tap opens Display, the X takes
/// that one setting off.
struct DisplayChips: View {
    /// Draws the page's fade behind itself and the top line (`ChipsFade`).
    /// Not on Buckets, which has a frost of its own there.
    var fades: Bool
    var open: () -> Void

    @Environment(SamplePlanner.self) private var planner

    private struct Chip: Identifiable {
        var id: String
        var lead: String?
        var label: String
        var remove: (inout DisplayPrefs) -> Void
    }

    private var chips: [Chip] {
        let prefs = planner.display
        var out: [Chip] = []
        if prefs.group != .project {
            out.append(Chip(id: "group", lead: "By", label: prefs.group.label) { $0.group = .project })
        }
        if prefs.sort != .default {
            out.append(Chip(id: "sort", lead: "Sorted by", label: prefs.sort.label) { $0.sort = .default })
        }
        if prefs.type != .all {
            out.append(Chip(id: "type", lead: "Showing", label: prefs.type.label) { $0.type = .all })
        }
        for value in prefs.orderedPriorities {
            out.append(Chip(id: "priority:\(value.rawValue)", label: value.label) { $0.togglePriority(value) })
        }
        for name in prefs.projects {
            let label = name == DisplayPrefs.noProject ? ContainerWords.noProject : name
            out.append(Chip(id: "project:\(name)", label: label) { $0.toggleProject(name == DisplayPrefs.noProject ? nil : name) })
        }
        if prefs.hideFinished {
            out.append(Chip(id: "hide-finished", label: "Hide finished") { $0.hideFinished = false })
        }
        return out
    }

    var body: some View {
        let chips = self.chips
        if !chips.isEmpty {
            ScrollView(.horizontal) {
                HStack(spacing: 6) {
                    ForEach(chips) { chip in
                        chipView(chip)
                    }
                }
                .padding(.horizontal, ShellMetrics.bottomRowInset)
                .padding(.vertical, 6)
            }
            .scrollIndicators(.hidden)
            .background { if fades { ChipsFade() } }
            .accessibilityLabel("Display settings")
        }
    }

    private func chipView(_ chip: Chip) -> some View {
        HStack(spacing: 0) {
            Button(action: open) {
                HStack(spacing: 5) {
                    if let lead = chip.lead {
                        Text(lead).foregroundStyle(.secondary)
                    }
                    Text(chip.label)
                        .fontWeight(.semibold)
                        .foregroundStyle(Color.primary)
                }
                .padding(.leading, 10)
                .padding(.trailing, 4)
                .frame(height: 28)
                .contentShape(Rectangle())
            }
            .accessibilityLabel(Text("\([chip.lead, chip.label].compactMap { $0 }.joined(separator: " ")). Open Display"))
            Button {
                withAnimation(.snappy) { chip.remove(&planner.display) }
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(.secondary)
                    .frame(width: 28, height: 28)
                    .contentShape(Rectangle())
            }
            .accessibilityLabel(Text("Remove \(chip.label)"))
        }
        .font(.footnote)
        .buttonStyle(.plain)
        .background {
            let shape = RoundedRectangle(cornerRadius: 9, style: .continuous)
            shape.fill(.ultraThinMaterial)
            shape.strokeBorder(ShellColors.frostRim, lineWidth: 0.5)
        }
    }
}
