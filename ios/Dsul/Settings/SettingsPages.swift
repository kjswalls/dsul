import DsulCore
import SwiftUI
import UIKit

// The pages behind the Settings list's rows (phone web's phone-settings.tsx).
// Every switch writes through SamplePlanner.change, one key a write.

/// Light, Dark or Auto, over what each looks like. The phone has the two
/// looks; the web's other themes are on the computer.
struct LookSettings: View {
    @Environment(\.colorScheme) private var colorScheme
    @AppStorage(AppLook.storageKey) private var lookRaw = AppLook.system.rawValue

    private var look: AppLook { AppLook(rawValue: lookRaw) ?? .system }

    var body: some View {
        SettingsScreen(title: "Look") {
            SettingsTray(label: "Mode", options: [AppLook.paper, .night, .system], selection: look,
                         word: { $0 == .paper ? "Light" : $0 == .night ? "Dark" : "Auto" },
                         pick: { lookRaw = $0.rawValue })
            HStack(spacing: 10) {
                ForEach([AppLook.paper, .night]) { tile in
                    LookTile(look: tile, chosen: AppLook.shown(look, in: colorScheme) == tile) {
                        lookRaw = tile.rawValue
                    }
                }
            }
            SettingsNote("Auto follows your phone. More themes are on the computer.")
        }
    }
}

/// Reminders, whether this phone may ring them, and the last call.
struct ReminderSettings: View {
    @Environment(SamplePlanner.self) private var planner
    @Environment(\.openURL) private var openURL
    /// The last call's time while it is being picked; sent once the wheel
    /// rests (`lastCallSend`).
    @State private var lastCallDraft: Date? = nil
    @State private var lastCallSend: Task<Void, Never>? = nil

    private var settings: PlannerSettings { planner.settings }
    private var hub: NotificationHub { .shared }

    var body: some View {
        SettingsScreen(title: "Reminders") {
            SettingsGroup {
                SettingsSwitchRow(title: "Habit reminders", detail: "A nudge at the time you set on each habit.",
                                  value: settings.remindersEnabled, change: { .reminders($0) }) { on in
                    // The tap that asks for reminders is the one that may ask
                    // for the permission they need.
                    if on && planner.isLive { Task { await hub.askPermissionIfNeeded() } }
                }
                if planner.isLive, let permission = hub.permission {
                    SettingsDivider()
                    phoneRow(permission)
                }
            }
            if settings.remindersEnabled != false {
                SettingsGroup {
                    SettingsSwitchRow(title: "Last call",
                                      detail: "One evening message naming what\u{2019}s open, and its streak.",
                                      value: settings.lastCallEnabled, change: { .lastCall($0) })
                    if settings.lastCallEnabled == true {
                        SettingsDivider()
                        lastCallTimeRow
                    }
                }
            }
            SettingsNote("Set a habit\u{2019}s own time on the habit.")
        }
        .task { await hub.refreshPermission() }
    }

    /// Whether iOS lets dsul notify here, and the way to change it.
    private func phoneRow(_ permission: NotificationPermission) -> some View {
        Button {
            if permission == .notDetermined {
                Task { await hub.askPermissionIfNeeded() }
            } else if let url = URL(string: UIApplication.openNotificationSettingsURLString) {
                openURL(url)
            }
        } label: {
            SettingsRowContent(title: "On this phone",
                               value: permission.canNotify ? "On" : permission == .denied ? "Off in iPhone Settings" : "Turn on")
        }
        .buttonStyle(.plain)
    }

    private var lastCallTime: String { settings.lastCallTime ?? "20:30" }

    @ViewBuilder
    private var lastCallTimeRow: some View {
        if planner.takesSetting(.lastCallTime(lastCallTime)) {
            DatePicker("Last call at", selection: Binding(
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
            SettingsValueRow(title: "Last call at", value: formatCueTime(lastCallTime, timeFormat: settings.timeFormat))
        }
    }

    private static func date(from hhmm: String) -> Date {
        let parts = hhmm.split(separator: ":").compactMap { Int($0) }
        var components = Calendar.current.dateComponents([.year, .month, .day], from: Date())
        components.hour = parts.first ?? 20
        components.minute = parts.count > 1 ? parts[1] : 30
        return Calendar.current.date(from: components) ?? Date()
    }

}

/// How the week and the clock read, and what Today keeps.
struct DaySettings: View {
    @Environment(SamplePlanner.self) private var planner

    private var settings: PlannerSettings { planner.settings }

    var body: some View {
        SettingsScreen(title: "Your day") {
            SettingsGroup {
                choice("Week starts on", options: [WeekStartDay.sunday, .monday, .saturday],
                       selection: settings.weekStartDay, word: SettingsWords.week, change: { .weekStartDay($0) })
                SettingsDivider()
                choice("Time format", options: [TimeFormat.twelveHour, .twentyFourHour],
                       selection: settings.timeFormat, word: SettingsWords.clock, change: { .timeFormat($0) })
            }
            SettingsGroup {
                SettingsSwitchRow(title: "Leftovers on Today",
                                  detail: "What you didn\u{2019}t get to, faded at the top of Today.",
                                  value: settings.leftoversOnToday, change: { .leftovers($0) })
            }
        }
    }

    /// The options across the row, or the value in words from a server older
    /// than the write.
    @ViewBuilder
    private func choice<Value: Hashable>(_ title: String, options: [Value], selection: Value,
                                         word: @escaping (Value) -> String,
                                         change: @escaping (Value) -> SettingChange) -> some View {
        if planner.takesSetting(change(selection)) {
            VStack(alignment: .leading, spacing: 8) {
                Text(title).font(.body).accessibilityHidden(true)
                SettingsTray(label: title, options: options, selection: selection, word: word,
                             pick: { planner.change(change($0)) })
            }
            .padding(.horizontal, 14)
            .padding(.top, 12)
            .padding(.bottom, 14)
        } else {
            SettingsValueRow(title: title, value: word(selection))
        }
    }
}

/// Who is signed in, and the two ways out. Delete account stays in the app
/// (App Review asks for it); its sheet opens over this one.
struct AccountSettings: View {
    /// Closes the whole sheet, before a sign out takes the planner away.
    var close: () -> Void
    @Environment(SamplePlanner.self) private var planner
    @Environment(AuthStore.self) private var auth
    @State private var asksToSignOut = false
    @State private var deletesAccount = false

    private var provider: String? {
        switch auth.session?.provider {
        case "google": "Google"
        case "apple": "Apple"
        default: nil
        }
    }

    var body: some View {
        SettingsScreen(title: "Account") {
            if planner.isLive {
                SettingsGroup {
                    SettingsValueRow(title: "Email", value: auth.email ?? "Signed in")
                    if let provider {
                        SettingsDivider()
                        SettingsValueRow(title: "Signed in with", value: provider)
                    }
                }
            } else {
                SettingsNote("This is sample data. Nothing here is saved.")
            }
            SettingsGroup {
                Button {
                    if planner.isLive && planner.unsentCount > 0 {
                        asksToSignOut = true
                    } else {
                        leave()
                    }
                } label: {
                    SettingsRowContent(title: planner.isLive ? "Sign out" : "Leave sample data",
                                       systemImage: "rectangle.portrait.and.arrow.right", leads: false)
                }
                .buttonStyle(.plain)
            }
            .alert(UnsentSignOutCopy.title(planner.unsentCount), isPresented: $asksToSignOut) {
                Button(UnsentSignOutCopy.stay, role: .cancel) {}
                Button(UnsentSignOutCopy.leave(planner.unsentCount), role: .destructive) { leave() }
            } message: {
                Text(UnsentSignOutCopy.message(planner.unsentCount))
            }
            if planner.isLive {
                SettingsGroup {
                    Button(role: .destructive) {
                        deletesAccount = true
                    } label: {
                        SettingsRowContent(title: "Delete account", systemImage: "trash", danger: true, leads: false)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .sheet(isPresented: $deletesAccount) { DeleteAccountSheet() }
    }

    private func leave() {
        close()
        if planner.isLive {
            let store = auth
            Task { await store.signOut() }
        } else {
            auth.leaveSample()
        }
    }
}

struct HelpSettings: View {
    var body: some View {
        SettingsScreen(title: "Help") {
            SettingsGroup {
                SettingsLinkRow(title: "Help and feedback", systemImage: "questionmark.circle", path: "/docs")
                SettingsDivider()
                SettingsLinkRow(title: "All settings", systemImage: "slider.horizontal.3", path: "/settings/rituals")
            }
            SettingsNote("Extensions, mods, layouts and shortcuts are easier on the computer, at do.dsul.app.")
        }
    }
}

/// A look's tile: a small list in the look's own colours, ringed in ink when
/// it is the one showing.
private struct LookTile: View {
    var look: AppLook
    var chosen: Bool
    var action: () -> Void

    private var ink: Color { look == .night ? .white : .black }

    var body: some View {
        Button(action: action) {
            VStack(spacing: 6) {
                VStack(alignment: .leading, spacing: 9) {
                    line(0.55, done: true)
                    line(0.8)
                    line(0.42)
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .fill(look == .night ? Color(white: 0.11) : Color(red: 0.98, green: 0.98, blue: 0.97)))
                .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .strokeBorder(chosen ? Color.primary : ShellColors.hairline, lineWidth: chosen ? 2 : 0.5))
                Text(look.title)
                    .font(.footnote.weight(chosen ? .semibold : .regular))
                    .foregroundStyle(chosen ? .primary : .secondary)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(PressScaleStyle(scale: 0.97))
        .accessibilityLabel(look.title)
        .accessibilityAddTraits(chosen ? .isSelected : [])
    }

    private func line(_ share: CGFloat, done: Bool = false) -> some View {
        HStack(spacing: 7) {
            RoundedRectangle(cornerRadius: 3, style: .continuous)
                .fill(done ? Color.accentColor : .clear)
                .strokeBorder(done ? .clear : ink.opacity(0.45), lineWidth: 1)
                .frame(width: 10, height: 10)
            Capsule().fill(ink.opacity(0.65))
                .frame(maxWidth: 110 * share).frame(height: 5)
        }
    }
}
