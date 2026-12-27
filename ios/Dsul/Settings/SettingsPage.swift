import DsulCore
import SwiftUI

/// Settings as a full sheet, opened from the avatar key: one short list
/// (Kirby's pick, 2026-12-27; phone web's phone-settings.tsx). Each row says
/// how the thing is set now and opens a page with room for the choice
/// (SettingsPages.swift). The list's header and account row sit over the relay
/// field under heavy frost, which fades out by the first card.
///
/// The close key or a pull down closes Settings from any page; a page's Back
/// key, or a swipe from the left edge, goes back to the list.
struct SettingsPage: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(SamplePlanner.self) private var planner
    @Environment(AuthStore.self) private var auth
    @AppStorage(AppLook.storageKey) private var lookRaw = AppLook.system.rawValue

    private var settings: PlannerSettings { planner.settings }

    var body: some View {
        NavigationStack {
            SettingsScreen(title: "Settings", isRoot: true, glows: true) {
                accountRow
                SettingsGroup {
                    pageRow("Look", systemImage: "circle.lefthalf.filled", value: SettingsWords.look(lookRaw)) {
                        LookSettings()
                    }
                    SettingsDivider()
                    pageRow("Reminders", systemImage: "bell", value: SettingsWords.reminders(settings)) {
                        ReminderSettings()
                    }
                    SettingsDivider()
                    pageRow("Your day", systemImage: "sunrise", value: SettingsWords.day(settings)) {
                        DaySettings()
                    }
                    SettingsDivider()
                    SettingsValueRow(title: "Vacation", systemImage: "beach.umbrella", value: vacationValue,
                                     detail: (currentTrip ?? upcomingTrip) == nil ? "Set a trip on the computer" : nil)
                }
                SettingsGroup {
                    // With no model this is the one place the phone offers AI:
                    // the key is entered in a browser, never here.
                    SettingsLinkRow(title: "AI", systemImage: "sparkle",
                                    value: planner.chatAvailable ? (planner.answererName ?? "On") : "Connect a model",
                                    path: "/settings/ai")
                    SettingsDivider()
                    SettingsLinkRow(title: "Connections", systemImage: "cable.connector", path: "/settings/connections")
                }
                SettingsGroup {
                    pageRow("Help and feedback", systemImage: "questionmark.circle") { HelpSettings() }
                }
            }
        }
        .environment(\.closeSettings, dismiss)
        .tint(Color.primary)
        .presentationDetents([.large])
        .presentationDragIndicator(.hidden)
    }

    // MARK: Account

    @ViewBuilder
    private var accountRow: some View {
        SettingsGroup {
            NavigationLink {
                AccountSettings(close: { dismiss() })
            } label: {
                HStack(spacing: 12) {
                    Text(planner.isLive ? AccountFormat.initials(auth.email) : "KI")
                        .font(.subheadline.weight(.semibold))
                        .frame(width: 40, height: 40)
                        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(ShellColors.well))
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(planner.isLive ? (auth.session?.displayName ?? auth.email ?? "Your account") : "Sample data")
                            .font(.body.weight(.medium))
                            .lineLimit(1)
                        Text(planner.isLive ? (auth.email ?? "Signed in") : "Nothing here is saved")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                    Spacer(minLength: 8)
                    RowChevron()
                }
                .settingsRow()
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint("Your account")
        }
    }

    // MARK: Vacation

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

    private func pageRow<Page: View>(_ title: String, systemImage: String, value: String? = nil,
                                     @ViewBuilder page: () -> Page) -> some View {
        NavigationLink(destination: page) {
            SettingsRowContent(title: title, systemImage: systemImage, value: value)
        }
        .buttonStyle(.plain)
    }
}

/// What the list's rows say (phone-settings.tsx).
enum SettingsWords {
    static func look(_ raw: String) -> String {
        let look = AppLook(rawValue: raw) ?? .system
        return look == .system ? "Auto" : look.title
    }

    /// Nil when the server could not say, so the row never says Off on a guess.
    static func reminders(_ settings: PlannerSettings) -> String? {
        guard let on = settings.remindersEnabled else { return nil }
        guard on else { return "Off" }
        guard settings.lastCallEnabled == true else { return "On" }
        return "On, last call \(formatCueTime(settings.lastCallTime ?? "20:30", timeFormat: settings.timeFormat))"
    }

    static func day(_ settings: PlannerSettings) -> String {
        "\(week(settings.weekStartDay).prefix(3)), \(clock(settings.timeFormat))"
    }

    static func week(_ day: WeekStartDay) -> String {
        switch day {
        case .sunday: "Sunday"
        case .monday: "Monday"
        case .saturday: "Saturday"
        }
    }

    static func clock(_ format: TimeFormat) -> String {
        format == .twentyFourHour ? "24-hour" : "12-hour"
    }
}

/// H1b: the relay field behind the header and the account row, under heavy
/// frost (the sheet's ground at 70% over a blur), solid to just past the account
/// row and gone by the first group. Still under Reduce Motion and in Low
/// Power Mode (RelayField's rule).
struct SettingsGlow: View {
    var height: CGFloat

    var body: some View {
        ZStack {
            RelayField(focalX: 0.5, focalY: 0.2, pitch: 18, period: 8)
                .blur(radius: 3)
            ShellColors.sheetGround.opacity(0.7)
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
