import DsulCore
import SwiftUI

// What the Settings sheet's pages are made of (phone web's sheet-parts.tsx):
// a bar with the title in the middle and Close in the right corner, and cards
// of rows.

/// One page of the sheet: its bar, then `content` in cards. Close is on every
/// page; all but the first (`isRoot`) have Back too.
struct SettingsScreen<Content: View>: View {
    var title: String
    var isRoot = false
    /// The relay field behind the bar and the first card.
    var glows = false
    @ViewBuilder var content: Content
    @Environment(\.dismiss) private var dismiss
    @Environment(\.closeSettings) private var closeSettings
    @Environment(SamplePlanner.self) private var planner

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                content
                if !isRoot, let error = planner.settingsError {
                    SettingsNote(error).accessibilityAddTraits(.updatesFrequently)
                }
            }
            .padding(.horizontal, ShellMetrics.bottomRowInset)
            .padding(.top, 8)
            .padding(.bottom, 40)
        }
        .scrollIndicators(.hidden)
        .scrollBounceBehavior(.basedOnSize)
        .safeAreaBar(edge: .top) { bar }
        .background(alignment: .top) { if glows { SettingsGlow(height: 210) } }
        .background(ShellColors.sheetGround.ignoresSafeArea())
        .toolbar(.hidden, for: .navigationBar)
        .navigationBarBackButtonHidden(true)
        .background(PopGestureHook())
    }

    private var bar: some View {
        ZStack {
            Text(title)
                .font(.headline)
                .accessibilityAddTraits(.isHeader)
            HStack {
                if !isRoot {
                    Button { dismiss() } label: {
                        QuietKeyLabel(systemName: "chevron.left", isLeading: true)
                    }
                    .buttonStyle(PressScaleStyle(scale: 0.94))
                    .padding(.leading, -QuietKeyLabel.inset)
                    .accessibilityLabel("Back")
                }
                Spacer()
                Button { closeSettings?() } label: { QuietKeyLabel(systemName: "xmark") }
                    .buttonStyle(PressScaleStyle(scale: 0.94))
                    .padding(.trailing, -QuietKeyLabel.inset)
                    .accessibilityLabel("Close")
            }
        }
        .frame(height: QuietKeyLabel.tapSize)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .padding(.horizontal, ShellMetrics.bottomRowInset)
        // The square is then 16pt from the top, as from the side.
        .padding(.top, ShellMetrics.bottomRowInset - QuietKeyLabel.inset)
        .padding(.bottom, 6)
    }
}

/// Rows in one card on the page, hairlines between them (`SettingsDivider`).
struct SettingsGroup<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        VStack(spacing: 0) { content }
            .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(ShellColors.face))
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous)
                .strokeBorder(ShellColors.hairline, lineWidth: 0.5))
    }
}

struct SettingsDivider: View {
    var body: some View {
        Rectangle().fill(ShellColors.hairline).frame(height: 0.5)
    }
}

/// A quiet line under a card.
struct SettingsNote: View {
    var text: String

    init(_ text: String) { self.text = text }

    var body: some View {
        Text(text)
            .font(.footnote)
            .foregroundStyle(.secondary)
            .padding(.horizontal, 14)
            .fixedSize(horizontal: false, vertical: true)
    }
}

extension View {
    /// A row's padding and its 48pt floor.
    func settingsRow() -> some View {
        padding(.horizontal, 14)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
    }
}

struct RowChevron: View {
    var body: some View {
        Image(systemName: "chevron.right")
            .font(.caption.weight(.semibold))
            .foregroundStyle(.tertiary)
            .accessibilityHidden(true)
    }
}

/// A tappable row's face: glyph, words, value, and the chevron when it `leads`
/// somewhere.
struct SettingsRowContent: View {
    var title: String
    var systemImage: String?
    var value: String?
    var danger = false
    var leads = true

    var body: some View {
        HStack(spacing: 10) {
            RowLabel(title: title, systemImage: systemImage, danger: danger)
            Spacer(minLength: 8)
            if let value {
                Text(value).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
            }
            if leads { RowChevron() }
        }
        .settingsRow()
        .contentShape(Rectangle())
    }
}

/// A row's words: an optional glyph, the title, and a quiet line under it.
struct RowLabel: View {
    var title: String
    var systemImage: String?
    var detail: String?
    var danger = false

    var body: some View {
        HStack(spacing: 12) {
            if let systemImage {
                Image(systemName: systemImage)
                    .font(.system(size: 15))
                    .foregroundStyle(danger ? Color.red : Color.secondary)
                    .frame(width: 20)
                    .accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: 1) {
                Text(title).font(.body).foregroundStyle(danger ? Color.red : Color.primary)
                if let detail {
                    Text(detail)
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }
}

/// A value that can't be changed here.
struct SettingsValueRow: View {
    var title: String
    var systemImage: String?
    var value: String
    var detail: String?

    var body: some View {
        HStack {
            RowLabel(title: title, systemImage: systemImage, detail: detail)
            Spacer(minLength: 8)
            Text(value).font(.subheadline).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle)
        }
        .settingsRow()
        .accessibilityElement(children: .combine)
    }
}

/// A row that opens a page of the web app.
struct SettingsLinkRow: View {
    var title: String
    var systemImage: String
    var value: String?
    var path: String
    @Environment(\.openURL) private var openURL

    var body: some View {
        Button {
            if let url = AppConfig.endpoint(path, origin: AppConfig.apiOrigin) { openURL(url) }
        } label: {
            SettingsRowContent(title: title, systemImage: systemImage, value: value)
        }
        .buttonStyle(.plain)
        .accessibilityHint("Opens in Safari")
    }
}

/// A switch the server takes, or its value in words when it can't be written
/// from here (an older server) or isn't known (nil).
struct SettingsSwitchRow: View {
    var title: String
    var detail: String?
    var value: Bool?
    var change: (Bool) -> SettingChange
    /// After the write, with what it was switched to.
    var then: (Bool) -> Void = { _ in }
    @Environment(SamplePlanner.self) private var planner

    var body: some View {
        if let value, planner.takesSetting(change(value)) {
            Toggle(isOn: Binding(get: { value }, set: { on in
                planner.change(change(on))
                then(on)
            })) {
                RowLabel(title: title, detail: detail)
            }
            // A switch that is on is state, which is what lime marks (the
            // sheet's tint is ink, for its text buttons).
            .tint(Color.accentColor)
            .settingsRow()
        } else {
            SettingsValueRow(title: title, value: value.map { $0 ? "On" : "Off" } ?? "On the computer", detail: detail)
        }
    }
}

/// A pick between two or three named options (the web's setting-tray.tsx,
/// `wide`): a sunk tray, the picked one a raised face with a lime tick.
struct SettingsTray<Value: Hashable>: View {
    var label: String
    var options: [Value]
    var selection: Value
    var word: (Value) -> String
    var pick: (Value) -> Void

    var body: some View {
        HStack(spacing: 2) {
            ForEach(options, id: \.self) { option in
                let on = option == selection
                Button {
                    if !on { pick(option) }
                } label: {
                    HStack(spacing: 5) {
                        if on {
                            Image(systemName: "checkmark")
                                .font(.system(size: 11, weight: .bold))
                                .foregroundStyle(Color.accentColor)
                                .accessibilityHidden(true)
                        }
                        Text(word(option))
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(on ? Color.primary : Color.secondary)
                            .lineLimit(1)
                            .minimumScaleFactor(0.8)
                    }
                    .frame(maxWidth: .infinity, minHeight: 40)
                    .background {
                        if on {
                            RoundedRectangle(cornerRadius: 10, style: .continuous)
                                .fill(ShellColors.key)
                                .shadow(color: .black.opacity(0.14), radius: 1.5, y: 1)
                        }
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .padding(3)
        .background(RoundedRectangle(cornerRadius: 13, style: .continuous).fill(ShellColors.well))
        .overlay(RoundedRectangle(cornerRadius: 13, style: .continuous)
            .strokeBorder(ShellColors.hairline, lineWidth: 0.5))
        .accessibilityElement(children: .contain)
        .accessibilityLabel(label)
    }
}
