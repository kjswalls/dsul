import DsulCore
import SwiftUI

/// Settings as a page (mobile overhaul phase 5, mock #d-r14 A4 and #d-r15
/// H1b), opened from the avatar key. A K5 back key and the title, then the
/// account row, both over the relay field under heavy frost (the page colour
/// at 70% over a soft blur) that fades out by the first group. Then the
/// groups the phone keeps: Look, Reminders, Today, AI, Help, and a line that
/// says everything else is on the computer; Sign out last.
///
/// Delete account stays one tap from the account row (App Review asks for
/// it in the app); it opens the planner's one sheet, which RootView presents
/// over this page. A back swipe from the left edge closes the page, as the
/// back key does.
struct SettingsPage: View {
    var onClose: () -> Void

    @Environment(SamplePlanner.self) private var planner
    @Environment(AuthStore.self) private var auth
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.openURL) private var openURL
    @Environment(\.shellSafeTop) private var safeTop
    @AppStorage(AppLook.storageKey) private var lookRaw = AppLook.system.rawValue
    /// The last call's time while it is being picked; sent once the wheel
    /// rests (`lastCallSend`).
    @State private var lastCallDraft: Date? = nil
    @State private var lastCallSend: Task<Void, Never>? = nil
    @State private var asksToSignOut = false

    private var look: AppLook { AppLook(rawValue: lookRaw) ?? .system }
    private var keysTop: CGFloat { max(ShellMetrics.keysTop, safeTop - 12) }
    private var settings: PlannerSettings { planner.settings }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                accountRow
                lookGroup
                remindersGroup
                todayGroup
                if let error = planner.settingsError {
                    Text(error)
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .padding(.horizontal, 4)
                        .accessibilityAddTraits(.updatesFrequently)
                }
                aiGroup
                helpGroup
                computerLine
                signOutGroup
            }
            .padding(.horizontal, ShellMetrics.bottomRowInset)
            .padding(.top, keysTop + ShellMetrics.contentTop - ShellMetrics.keysTop - safeTop)
            .padding(.bottom, 40)
        }
        .scrollIndicators(.hidden)
        .background(alignment: .top) { SettingsGlow(height: keysTop + 190) }
        .background(ShellColors.paper.ignoresSafeArea())
        .overlay(alignment: .top) { header }
        .tint(Color.primary)
        // A swipe in from the left edge goes back, as a pushed page's does.
        .simultaneousGesture(DragGesture(minimumDistance: 20).onEnded { value in
            if value.startLocation.x < 28, value.translation.width > 80,
               abs(value.translation.height) < value.translation.width {
                onClose()
            }
        })
        .accessibilityAction(.escape, onClose)
    }

    // MARK: Header

    private var header: some View {
        ZStack {
            Text("Settings")
                .font(.headline)
                .accessibilityAddTraits(.isHeader)
            HStack {
                Button(action: onClose) {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(Color.primary)
                        .frame(width: ShellMetrics.keySize, height: ShellMetrics.keySize)
                        .background(FrostKeyBackground())
                        .contentShape(RoundedRectangle(cornerRadius: ShellMetrics.keyCorner, style: .continuous))
                }
                .buttonStyle(PressScaleStyle(scale: 0.94))
                .accessibilityLabel("Back")
                Spacer()
            }
        }
        .frame(height: ShellMetrics.keySize)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .padding(.horizontal, ShellMetrics.bottomRowInset)
        .padding(.top, keysTop)
        .ignoresSafeArea(edges: .top)
    }

    // MARK: Account

    private var displayName: String? { auth.session?.displayName }

    private var providerLine: String {
        switch auth.session?.provider {
        case "google": "Signed in with Google"
        case "apple": "Signed in with Apple"
        default: auth.email ?? "Signed in"
        }
    }

    @ViewBuilder
    private var accountRow: some View {
        HStack(spacing: 12) {
            Text(planner.isLive ? AccountFormat.initials(auth.email) : "KI")
                .font(.subheadline.weight(.semibold))
                .frame(width: ShellMetrics.keySize, height: ShellMetrics.keySize)
                .background(FrostKeyBackground())
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(planner.isLive ? (displayName ?? auth.email ?? "Your account") : "Sample data")
                    .font(.body.weight(.semibold))
                    .lineLimit(1)
                Text(planner.isLive ? providerLine : "Nothing here is saved")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            Spacer(minLength: 8)
            if planner.isLive {
                Menu {
                    Section(auth.email ?? "Signed in") {
                        Button(role: .destructive) {
                            planner.activeSheet = .deleteAccount
                        } label: {
                            Label("Delete account\u{2026}", systemImage: "person.crop.circle.badge.xmark")
                        }
                    }
                } label: {
                    HStack(spacing: 3) {
                        Text("Account")
                        Image(systemName: "chevron.right").font(.caption2.weight(.semibold))
                    }
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .accessibilityLabel("Account")
                .accessibilityHint("Delete account")
            }
        }
        .accessibilityElement(children: .contain)
    }

    // MARK: Look

    private var lookGroup: some View {
        SettingsGroup("Look") {
            HStack(spacing: 10) {
                ForEach([AppLook.paper, .night]) { tile in
                    LookTile(look: tile, chosen: AppLook.shown(look, in: colorScheme) == tile) {
                        lookRaw = tile.rawValue
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            SettingsDivider()
            Toggle("Match the phone", isOn: Binding(
                get: { look == .system },
                set: { on in
                    lookRaw = on ? AppLook.system.rawValue : AppLook.shown(.system, in: colorScheme).rawValue
                }))
                .tint(Color.accentColor)
                .settingsRow()
        }
    }

    // MARK: Reminders

    private var remindersGroup: some View {
        SettingsGroup("Reminders") {
            switchRow("Habit reminders", systemImage: "bell", value: settings.remindersEnabled,
                      change: { .reminders($0) })
            SettingsDivider()
            switchRow("Last call", detail: "When a streak is about to break", value: settings.lastCallEnabled,
                      change: { .lastCall($0) })
            if settings.lastCallEnabled == true {
                SettingsDivider()
                lastCallTimeRow
            }
        }
    }

    private var lastCallTime: String { settings.lastCallTime ?? "20:30" }

    @ViewBuilder
    private var lastCallTimeRow: some View {
        if planner.takesSetting(.lastCallTime(lastCallTime)) {
            DatePicker("At", selection: Binding(
                get: { lastCallDraft ?? Self.date(from: lastCallTime) },
                set: { picked in
                    lastCallDraft = picked
                    lastCallSend?.cancel()
                    lastCallSend = Task {
                        try? await Task.sleep(for: .milliseconds(700))
                        guard !Task.isCancelled else { return }
                        let parts = Calendar.current.dateComponents([.hour, .minute], from: picked)
                        planner.change(.lastCallTime(SettingChange.timeString(hour: parts.hour ?? 20,
                                                                              minute: parts.minute ?? 30)))
                        lastCallDraft = nil
                    }
                }), displayedComponents: .hourAndMinute)
                .settingsRow()
        } else {
            valueRow("At", value: formatCueTime(lastCallTime, timeFormat: settings.timeFormat))
        }
    }

    private static func date(from hhmm: String) -> Date {
        let parts = hhmm.split(separator: ":").compactMap { Int($0) }
        var components = Calendar.current.dateComponents([.year, .month, .day], from: Date())
        components.hour = parts.first ?? 20
        components.minute = parts.count > 1 ? parts[1] : 30
        return Calendar.current.date(from: components) ?? Date()
    }

    // MARK: Today

    private var todayGroup: some View {
        SettingsGroup("Today") {
            switchRow("Leftovers on Today", systemImage: "leaf", value: settings.leftoversOnToday,
                      change: { .leftovers($0) })
            SettingsDivider()
            valueRow("Vacation mode", systemImage: "paperplane", value: vacationValue,
                     detail: (currentTrip ?? upcomingTrip) == nil ? "Set a trip on the computer" : nil)
        }
    }

    /// The trip today falls in: started, and not yet at its day back.
    private var currentTrip: AwayPeriod? {
        let today = planner.today.description
        return planner.awayPeriods.first { trip in
            trip.startsOn <= today && (trip.endsOn.map { today < $0 } ?? true)
        }
    }

    /// A trip that has not started yet (`upcomingAway`, lib/away.ts).
    private var upcomingTrip: AwayPeriod? {
        let today = planner.today.description
        return planner.awayPeriods.first { $0.startsOn > today }
    }

    private var vacationValue: String {
        guard let trip = currentTrip else {
            guard let first = upcomingTrip.flatMap({ DayString($0.startsOn) }) else { return "Off" }
            return "From \(shortDay(first))"
        }
        guard let back = trip.endsOn.flatMap({ DayString($0) }) else { return "Away" }
        return "Back \(shortDay(back))"
    }

    private func shortDay(_ day: DayString) -> String {
        day.localDate().formatted(.dateTime.month(.abbreviated).day())
    }

    // MARK: AI

    /// With chat available, AI says so; with none, this is the one place the
    /// phone mentions AI: Connect a model, on the computer or in a browser,
    /// where the key is entered (the phone never takes one).
    private var aiGroup: some View {
        SettingsGroup(nil) {
            linkRow("AI", systemImage: "sparkle",
                    value: planner.chatAvailable ? "On" : "Connect a model",
                    url: AppConfig.endpoint("/settings/ai", origin: AppConfig.apiOrigin))
        }
    }

    // MARK: Help

    private var helpGroup: some View {
        SettingsGroup(nil) {
            linkRow("Help and feedback", systemImage: "questionmark.circle", value: nil,
                    url: AppConfig.endpoint("/docs", origin: AppConfig.apiOrigin))
        }
    }

    private var computerLine: some View {
        Text("Looks, extensions, keyboard shortcuts and the rest of Settings are on the computer, at do.dsul.app.")
            .font(.footnote)
            .foregroundStyle(.secondary)
            .padding(.horizontal, 4)
            .fixedSize(horizontal: false, vertical: true)
    }

    // MARK: Sign out

    private var signOutGroup: some View {
        SettingsGroup(nil) {
            Button {
                if planner.isLive && planner.unsentCount > 0 {
                    asksToSignOut = true
                } else {
                    leave()
                }
            } label: {
                Text(planner.isLive ? "Sign out" : "Leave sample data")
                    .foregroundStyle(.red)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .settingsRow()
            .alert(UnsentSignOutCopy.title(planner.unsentCount), isPresented: $asksToSignOut) {
                Button(UnsentSignOutCopy.stay, role: .cancel) {}
                Button(UnsentSignOutCopy.leave(planner.unsentCount), role: .destructive) { leave() }
            } message: {
                Text(UnsentSignOutCopy.message(planner.unsentCount))
            }
        }
    }

    private func leave() {
        onClose()
        if planner.isLive {
            let store = auth
            Task { await store.signOut() }
        } else {
            auth.leaveSample()
        }
    }

    // MARK: Rows

    /// A switch the server takes, or its value in words when it can't be
    /// written from here (an older server) or isn't known (nil).
    @ViewBuilder
    private func switchRow(_ title: String, systemImage: String? = nil, detail: String? = nil, value: Bool?,
                           change: @escaping (Bool) -> SettingChange) -> some View {
        if let value, planner.takesSetting(change(value)) {
            Toggle(isOn: Binding(get: { value }, set: { planner.change(change($0)) })) {
                RowLabel(title: title, systemImage: systemImage, detail: detail)
            }
            // A switch that is on is state, which is what lime marks (the
            // page's tint is ink, for its text buttons).
            .tint(Color.accentColor)
            .settingsRow()
        } else {
            valueRow(title, systemImage: systemImage,
                     value: value.map { $0 ? "On" : "Off" } ?? "On the computer", detail: detail)
        }
    }

    private func valueRow(_ title: String, systemImage: String? = nil, value: String,
                          detail: String? = nil) -> some View {
        HStack {
            RowLabel(title: title, systemImage: systemImage, detail: detail)
            Spacer(minLength: 8)
            Text(value).font(.subheadline).foregroundStyle(.secondary)
        }
        .settingsRow()
        .accessibilityElement(children: .combine)
    }

    private func linkRow(_ title: String, systemImage: String, value: String?, url: URL?) -> some View {
        Button {
            if let url { openURL(url) }
        } label: {
            HStack {
                RowLabel(title: title, systemImage: systemImage, detail: nil)
                Spacer(minLength: 8)
                if let value { Text(value).font(.subheadline).foregroundStyle(.secondary) }
                Image(systemName: "chevron.right")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.tertiary)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .settingsRow()
        .accessibilityHint("Opens in Safari")
    }
}

/// A row's words: an optional glyph, the title, and a quiet line under it.
private struct RowLabel: View {
    var title: String
    var systemImage: String?
    var detail: String?

    var body: some View {
        HStack(spacing: 10) {
            if let systemImage {
                Image(systemName: systemImage)
                    .font(.system(size: 14))
                    .foregroundStyle(.secondary)
                    .frame(width: 18)
                    .accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: 1) {
                Text(title).font(.body)
                if let detail {
                    Text(detail).font(.caption).foregroundStyle(.secondary)
                }
            }
        }
    }
}

/// A group: a quiet label over a card on the page (the mock's white card in
/// Paper, a raised face in Night).
private struct SettingsGroup<Content: View>: View {
    var title: String?
    @ViewBuilder var content: Content

    init(_ title: String?, @ViewBuilder content: () -> Content) {
        self.title = title
        self.content = content()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let title {
                Text(title)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .padding(.horizontal, 4)
                    .accessibilityAddTraits(.isHeader)
            }
            VStack(spacing: 0) { content }
                .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(ShellColors.face))
                .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .strokeBorder(ShellColors.hairline, lineWidth: 0.5))
        }
    }
}

private struct SettingsDivider: View {
    var body: some View {
        Rectangle().fill(ShellColors.hairline).frame(height: 0.5).padding(.leading, 14)
    }
}

private extension View {
    /// A row's padding and its 44pt floor.
    func settingsRow() -> some View {
        padding(.horizontal, 14)
            .padding(.vertical, 6)
            .frame(minHeight: 46)
    }
}

/// A look's tile: "Aa" on the look's own page colour, its name under it,
/// ringed in ink when chosen.
private struct LookTile: View {
    var look: AppLook
    var chosen: Bool
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(spacing: 5) {
                Text("Aa")
                    .font(.system(.subheadline, design: .serif).weight(.semibold))
                    .foregroundStyle(look == .night ? Color.white : Color.black)
                    .frame(width: 56, height: 42)
                    .background(RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .fill(look == .night ? Color(white: 0.11) : Color(red: 0.98, green: 0.98, blue: 0.97)))
                    .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .strokeBorder(chosen ? Color.primary : ShellColors.hairline, lineWidth: chosen ? 2 : 0.5))
                Text(look.title)
                    .font(.caption2.weight(chosen ? .semibold : .regular))
                    .foregroundStyle(chosen ? .primary : .secondary)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(PressScaleStyle(scale: 0.95))
        .accessibilityLabel(look.title)
        .accessibilityAddTraits(chosen ? .isSelected : [])
    }
}

/// H1b: the relay field behind the header and the account row, under heavy
/// frost (the page colour at 70% over a blur), solid to just past the account
/// row and gone by the first group. Still under Reduce Motion and in Low
/// Power Mode (RelayField's rule).
private struct SettingsGlow: View {
    var height: CGFloat

    var body: some View {
        ZStack {
            RelayField(focalX: 0.5, focalY: 0.2, pitch: 18, period: 8)
                .blur(radius: 3)
            ShellColors.paper.opacity(0.7)
        }
        .frame(height: height)
        .mask {
            LinearGradient(stops: [
                .init(color: .black, location: 0),
                .init(color: .black, location: 0.55),
                .init(color: .clear, location: 1),
            ], startPoint: .top, endPoint: .bottom)
        }
        .ignoresSafeArea(edges: .top)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}
