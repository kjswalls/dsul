import SwiftUI
import DsulCore

// The field's + key and the menus it opens (Kirby 2026-12-26), the phone
// web's components/mobile/plus-menu.tsx:
// - On Today and Braindump (P2) it sets details for the next add: photos or
//   files, a time and a repeat (Today only, they need a day) and a project.
//   They wait in a strip over the field until ↵ files the item; the files are
//   then added to it (ItemFiles.swift), a picture shown as its thumbnail (N1).
// - On Ask (A2) it adds pictures, from the library or the camera, or an item
//   or a project: an item as an @mention, a project as the web's "About my …"
//   words, so nothing new reaches the AI's context.
// - While a menu is open the + springs round into a × (K2); the key keeps
//   its own face.

/// The field's + key: a grey key whose glyph turns 45° into a × while its
/// menu is open. A self-contained view, so the field can place it anywhere.
struct PlusKey: View {
    var open: Bool
    var enabled: Bool = true
    /// Ask is still finding your AI: the hopping mark in the +'s place.
    var finding: Bool = false
    var label: String
    var action: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Button(action: action) {
            Group {
                if finding {
                    AskMarkHopping()
                        .frame(width: 15, height: 15)
                } else {
                    Image(systemName: "plus")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(enabled ? Color.primary : Color.secondary)
                        .rotationEffect(.degrees(open ? 45 : 0))
                        .animation(reduceMotion ? nil : .spring(response: 0.32, dampingFraction: 0.55), value: open)
                }
            }
            .frame(width: ShellMetrics.fieldKey, height: ShellMetrics.fieldKey)
            .background(FrostFieldKeyFace())
            .contentShape(Rectangle())
        }
        .buttonStyle(PressScaleStyle(scale: 0.92))
        .disabled(!enabled)
        .accessibilityLabel(label)
        .accessibilityValue(open ? "Open" : "")
        .accessibilityAddTraits(open ? .isSelected : [])
    }
}

/// The menu's frosted card, over the field's left end.
private struct PlusCard<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 16, style: .continuous)
        VStack(alignment: .leading, spacing: 0) { content }
            .padding(4)
            .frame(width: 250, alignment: .leading)
            .background {
                ZStack {
                    shape.fill(.ultraThinMaterial)
                    shape.fill(ShellColors.face.opacity(0.72))
                }
                .shadow(color: .black.opacity(0.12), radius: 16, y: 8)
            }
            .overlay(shape.strokeBorder(ShellColors.hairline, lineWidth: 0.5))
            .frame(maxWidth: .infinity, alignment: .leading)
            .transition(.scale(scale: 0.92, anchor: .bottomLeading).combined(with: .opacity))
    }
}

/// One row of a menu: an icon, the words, and what's set or a chevron.
private struct PlusRow: View {
    var icon: String
    var title: String
    var detail: String? = nil
    var chevron: Bool = false
    var checked: Bool = false
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 10) {
                Image(systemName: icon)
                    .font(.system(size: 15, weight: .regular))
                    .frame(width: 22)
                    .foregroundStyle(Color.secondary)
                Text(title)
                    .font(.callout)
                    .foregroundStyle(Color.primary)
                    .lineLimit(1)
                Spacer(minLength: 4)
                if let detail {
                    Text(detail)
                        .font(.footnote)
                        .foregroundStyle(Color.secondary)
                        .lineLimit(1)
                }
                if checked {
                    Image(systemName: "checkmark")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Color.primary)
                }
                if chevron {
                    Image(systemName: "chevron.right")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Color.secondary)
                }
            }
            .padding(.horizontal, 10)
            .frame(minHeight: 44)
            .contentShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
        .buttonStyle(PlusRowStyle())
    }
}

private struct PlusRowStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous)
                .fill(configuration.isPressed ? ShellColors.well : .clear))
    }
}

/// A sub-view's head: back to the menu's first view.
private struct PlusBack: View {
    var title: String
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Image(systemName: "chevron.left")
                    .font(.system(size: 12, weight: .semibold))
                Text(title)
                    .font(.footnote.weight(.semibold))
                Spacer(minLength: 0)
            }
            .foregroundStyle(Color.secondary)
            .padding(.horizontal, 10)
            .frame(minHeight: 36)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Back")
    }
}

/// "09:30" in the user's clock.
func addTimeLabel(_ time: String, timeFormat: TimeFormat) -> String {
    guard let minutes = minutesAfterMidnight(time) else { return time }
    return formatClock(minutes, timeFormat: timeFormat)
}

/// Today's and Braindump's + menu (P2). `dated` is an add to Today, which
/// alone takes a time and a repeat.
struct CapturePlusMenu: View {
    @Binding var details: AddDetails
    var dated: Bool
    var projects: [ProjectChoice]
    var timeFormat: TimeFormat
    /// May a photo or file go with the add (files on the server, room left)?
    var files: Bool = false
    var onFiles: (FileSource) -> Void = { _ in }
    var onClose: () -> Void

    private enum Page { case root, files, time, project, repeats }
    @State private var page: Page = .root
    @State private var pickedTime = Date()

    var body: some View {
        PlusCard {
            switch page {
            case .root: root
            case .files: filesPage
            case .time: timePage
            case .project: projectPage
            case .repeats: repeatPage
            }
        }
        .animation(.snappy(duration: 0.2), value: page)
    }

    @ViewBuilder private var root: some View {
        if files {
            PlusRow(icon: "photo.badge.plus", title: "Photo or file", chevron: true) { page = .files }
        }
        if dated {
            PlusRow(icon: "clock", title: "Time",
                    detail: details.startTime.map { addTimeLabel($0, timeFormat: timeFormat) },
                    chevron: true) {
                pickedTime = Self.date(details.startTime) ?? Self.nextHalfHour()
                page = .time
            }
        }
        if !projects.isEmpty {
            PlusRow(icon: "folder", title: "Project", detail: details.projectName, chevron: true) {
                page = .project
            }
        }
        if dated {
            PlusRow(icon: "repeat", title: "Repeat",
                    detail: details.repeatFrequency.map(repeatFrequencyLabel), chevron: true) {
                page = .repeats
            }
        }
        if !dated && projects.isEmpty && !files {
            Text("Make a project in Organize to file adds here.")
                .font(.footnote)
                .foregroundStyle(Color.secondary)
                .padding(10)
        }
    }

    /// The web's file input offers these three on an iPhone.
    @ViewBuilder private var filesPage: some View {
        PlusBack(title: "Photo or file") { page = .root }
        PlusRow(icon: "photo.on.rectangle", title: "Photo library") { onFiles(.library) }
        if CameraPicker.isAvailable {
            PlusRow(icon: "camera", title: "Take photo") { onFiles(.camera) }
        }
        PlusRow(icon: "folder", title: "Choose a file") { onFiles(.files) }
    }

    @ViewBuilder private var timePage: some View {
        PlusBack(title: "Time") { page = .root }
        DatePicker("Time", selection: $pickedTime, displayedComponents: .hourAndMinute)
            .datePickerStyle(.wheel)
            .labelsHidden()
            .frame(height: 150)
            .clipped()
            .frame(maxWidth: .infinity)
        PlusRow(icon: "checkmark", title: "Set time") {
            let c = Calendar.current.dateComponents([.hour, .minute], from: pickedTime)
            details.startTime = minutesToTime((c.hour ?? 0) * 60 + (c.minute ?? 0))
            onClose()
        }
    }

    @ViewBuilder private var projectPage: some View {
        PlusBack(title: "Project") { page = .root }
        ScrollView {
            VStack(spacing: 0) {
                ForEach(projects) { p in
                    PlusRow(icon: "folder", title: p.name, checked: details.projectId == p.id) {
                        if details.projectId == p.id {
                            details.projectId = nil
                            details.projectName = nil
                        } else {
                            details.projectId = p.id
                            details.projectName = p.name
                        }
                        onClose()
                    }
                }
            }
        }
        .scrollBounceBehavior(.basedOnSize)
        .frame(maxHeight: 264)
    }

    @ViewBuilder private var repeatPage: some View {
        PlusBack(title: "Repeat") { page = .root }
        ForEach(addRepeats, id: \.self) { f in
            PlusRow(icon: "repeat", title: repeatFrequencyLabel(f), checked: details.repeatFrequency == f) {
                details.repeatFrequency = details.repeatFrequency == f ? nil : f
                onClose()
            }
        }
    }

    private static func date(_ time: String?) -> Date? {
        guard let time, let m = minutesAfterMidnight(time) else { return nil }
        return Calendar.current.date(bySettingHour: m / 60, minute: m % 60, second: 0, of: Date())
    }

    private static func nextHalfHour() -> Date {
        let now = Date()
        let c = Calendar.current.dateComponents([.hour, .minute], from: now)
        let m = min(23 * 60 + 30, ((c.hour ?? 0) * 60 + (c.minute ?? 0)) / 30 * 30 + 30)
        return Calendar.current.date(bySettingHour: m / 60, minute: m % 60, second: 0, of: now) ?? now
    }
}

/// What the + menu set, over the field: a chip each, with a × to drop it.
struct AddDetailsStrip: View {
    @Binding var details: AddDetails
    @Binding var files: [PickedFile]
    var timeFormat: TimeFormat

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(files) { file in
                    fileChip(file)
                }
                if let time = details.startTime {
                    chip("clock", addTimeLabel(time, timeFormat: timeFormat)) { details.startTime = nil }
                }
                if let name = details.projectName {
                    chip("folder", name) {
                        details.projectId = nil
                        details.projectName = nil
                    }
                }
                if let f = details.repeatFrequency {
                    chip("repeat", repeatFrequencyLabel(f)) { details.repeatFrequency = nil }
                }
            }
            .padding(.horizontal, 4)
        }
        .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
    }

    /// N1: a picture as its thumbnail alone, any other file as its type's
    /// badge and name; a × in the corner takes it out.
    private func fileChip(_ file: PickedFile) -> some View {
        let shape = RoundedRectangle(cornerRadius: 8, style: .continuous)
        let remove = { files.removeAll { $0.id == file.id } }
        return HStack(spacing: 6) {
            ZStack {
                shape.fill(ShellColors.well)
                if let preview = file.preview {
                    Image(uiImage: preview).resizable().scaledToFill()
                } else {
                    Text(itemFileBadge(name: file.name, mime: file.mime))
                        .font(.system(size: 8, weight: .bold))
                        .foregroundStyle(Color.secondary)
                }
            }
            .frame(width: 28, height: 28)
            .clipShape(shape)
            if file.preview == nil {
                Text(file.name)
                    .font(.footnote)
                    .lineLimit(1)
                    .truncationMode(.middle)
                    .frame(maxWidth: 120)
            }
            Button(action: remove) {
                Image(systemName: "xmark")
                    .font(.system(size: 9, weight: .bold))
                    .foregroundStyle(Color.secondary)
                    .frame(width: 22, height: 28)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Remove \(file.name)")
        }
        .frame(height: 28)
        .background(RoundedRectangle(cornerRadius: 9, style: .continuous).fill(ShellColors.face))
        .overlay(RoundedRectangle(cornerRadius: 9, style: .continuous).strokeBorder(ShellColors.hairline, lineWidth: 0.5))
    }

    private func chip(_ icon: String, _ words: String, remove: @escaping () -> Void) -> some View {
        HStack(spacing: 5) {
            Image(systemName: icon)
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(Color.secondary)
            Text(words)
                .font(.footnote)
                .lineLimit(1)
            Button(action: remove) {
                Image(systemName: "xmark")
                    .font(.system(size: 9, weight: .bold))
                    .foregroundStyle(Color.secondary)
                    .frame(width: 24, height: 28)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Remove \(words)")
        }
        .padding(.leading, 10)
        .frame(height: 28)
        .background(Capsule().fill(ShellColors.face))
        .overlay(Capsule().strokeBorder(ShellColors.hairline, lineWidth: 0.5))
    }
}

/// Ask's + menu (A2): pictures for a model, and an item or a project, found
/// by typing.
struct AskPlusMenu: View {
    /// May a picture go with the question (a model answers, room for one more)?
    var pictures: Bool
    var camera: Bool
    var items: [SampleItem]
    var projects: [ProjectChoice]
    var onLibrary: () -> Void
    var onCamera: () -> Void
    var onItem: (String) -> Void
    var onProject: (ProjectChoice) -> Void

    @State private var finding = false
    @State private var query = ""
    @FocusState private var findFocused: Bool

    var body: some View {
        PlusCard {
            if finding {
                PlusBack(title: "An item or project") {
                    finding = false
                    query = ""
                }
                TextField("Find an item or project", text: $query)
                    .font(.callout)
                    .focused($findFocused)
                    .submitLabel(.done)
                    .padding(.horizontal, 10)
                    .frame(height: 38)
                    .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(ShellColors.well))
                    .padding(.horizontal, 4)
                    .padding(.bottom, 4)
                    .onAppear { findFocused = true }
                results
            } else {
                if pictures {
                    PlusRow(icon: "photo.on.rectangle", title: "Photo library", action: onLibrary)
                    if camera {
                        PlusRow(icon: "camera", title: "Take photo", action: onCamera)
                    }
                }
                PlusRow(icon: "at", title: "An item or project\u{2026}") { finding = true }
            }
        }
        .animation(.snappy(duration: 0.2), value: finding)
    }

    @ViewBuilder private var results: some View {
        let hitProjects = projectHits
        let hitItems = itemHits
        ScrollView {
            VStack(spacing: 0) {
                ForEach(hitProjects) { p in
                    PlusRow(icon: "folder", title: p.name) { onProject(p) }
                }
                ForEach(hitItems) { item in
                    PlusRow(icon: item.isHabit ? "repeat" : "circle", title: item.title) {
                        onItem(item.title.trimmingCharacters(in: .whitespacesAndNewlines))
                    }
                }
                if hitProjects.isEmpty && hitItems.isEmpty {
                    Text("Nothing by that name")
                        .font(.footnote)
                        .foregroundStyle(Color.secondary)
                        .padding(10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
        .scrollBounceBehavior(.basedOnSize)
        .frame(maxHeight: 264)
    }

    /// lib/chat-mentions.ts `MAX_MENTION_CHOICES`.
    private static let maxChoices = 6

    private var folded: String { jsLowercased(query.trimmingCharacters(in: .whitespacesAndNewlines)) }

    private var projectHits: [ProjectChoice] {
        let q = folded
        let hits = q.isEmpty ? projects : projects.filter { $0.key.contains(q) }
        return Array(hits.prefix(Self.maxChoices))
    }

    /// lib/chat-mentions.ts `mentionChoices`: titles holding the query, a
    /// title that starts with it first, a step after its peers, a finished
    /// one last (and none at all before anything is typed).
    private var itemHits: [SampleItem] {
        let q = folded
        var scored: [(item: SampleItem, rank: Int)] = []
        for item in items {
            let title = item.title.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !title.isEmpty else { continue }
            let lower = jsLowercased(title)
            let at: String.Index?
            if q.isEmpty { at = lower.startIndex } else { at = lower.range(of: q)?.lowerBound }
            guard let at else { continue }
            let finished = Self.isFinished(item)
            if q.isEmpty && finished { continue }
            let rank = (finished ? 4 : 0) + (at == lower.startIndex ? 0 : 2)
                + ((item.parentItemId ?? "").isEmpty ? 0 : 1)
            scored.append((item, rank))
        }
        scored.sort { a, b in
            a.rank != b.rank ? a.rank < b.rank
                : a.item.title.localizedStandardCompare(b.item.title) == .orderedAscending
        }
        return scored.prefix(Self.maxChoices).map { $0.item }
    }

    private static func isFinished(_ item: SampleItem) -> Bool {
        guard !item.isHabit, !isRecurring(RepeatRule(frequency: item.repeatFrequency, days: item.repeatDays,
                                                    monthDay: item.repeatMonthDay))
        else { return false }
        return item.status == caps(item.typeName).doneStatus || item.status == "cancelled"
    }
}
