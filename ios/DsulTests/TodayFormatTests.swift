import DsulCore
import Foundation
import Testing
#if canImport(UIKit)
import UIKit
#endif
@testable import Dsul

/// Week's words (design §4.1, §4.2, §4.3): the scope and the capsule, the
/// week's title and range, and a day's heading. Pinned to en_US. The range is
/// iOS's own interval format, whose spaces around the dash are thin ones
/// (U+2009) in current ICU, so a check reads them as plain spaces and pins
/// only the dash and the words. Runs in the Linux shim; the symbol check
/// needs UIKit and runs on the xcode-27 runner only.
@MainActor
@Suite struct TodayFormatTests {
    private let us = Locale(identifier: "en_US")
    /// A Wednesday. Its week is Oct 19 to 25 from Monday, Oct 18 to 24 from
    /// Sunday, and Oct 17 to 23 from Saturday.
    private let today = DayString("2026-10-21")!

    private func day(_ s: String) -> DayString { DayString(s)! }

    /// The interval formatter's spaces (thin, narrow no-break, no-break)
    /// read as plain ones.
    private func plain(_ s: String) -> String {
        return s.replacingOccurrences(of: "\u{2009}", with: " ")
            .replacingOccurrences(of: "\u{202F}", with: " ")
            .replacingOccurrences(of: "\u{00A0}", with: " ")
    }

    private func range(_ start: String, today: DayString? = nil) -> String {
        return plain(PlannerFormat.weekRange(start: day(start), today: today ?? self.today, locale: us))
    }

    // MARK: The scope

    /// The stored values are what @AppStorage keeps: add, never rename.
    @Test func theScopeKeepsItsStoredValues() {
        #expect(TodayScope.allCases == [.day, .week])
        #expect(TodayScope.day.rawValue == "day")
        #expect(TodayScope.week.rawValue == "week")
        #expect(TodayScope.storageKey == "today.scope")
        #expect(TodayLayout.storageKey == "today.layout")
        #expect(TodayLayout.allCases.map(\.rawValue) == ["list", "buckets", "schedule"])
        #expect(TodayScope(rawValue: "month") == nil)
    }

    /// Schedule has no week form yet (design PR 10), and Week Buckets is
    /// computer only on the phone (mobile overhaul): a stored Week draws Day
    /// on both, and VoiceOver hears "day". The title menu's Week track is
    /// List and Schedule.
    @Test func onlyListHasAWeekOnThePhone() {
        #expect(TodayLayout.list.hasWeek)
        #expect(!TodayLayout.buckets.hasWeek)
        #expect(!TodayLayout.schedule.hasWeek)
        #expect(TodayLayout.list.effectiveScope(.week) == .week)
        #expect(TodayLayout.buckets.effectiveScope(.week) == .day)
        #expect(TodayLayout.schedule.effectiveScope(.week) == .day)
        for layout in TodayLayout.allCases {
            #expect(layout.effectiveScope(.day) == .day)
        }
        #expect(TodayLayout.list.scopes == [.day, .week])
        #expect(TodayLayout.buckets.scopes == [.day])
        #expect(TodayLayout.schedule.scopes == [.day])
        #expect(TodayLayout.shown(in: .day) == [.list, .buckets, .schedule])
        #expect(TodayLayout.shown(in: .week) == [.list, .schedule])
    }

    // MARK: Week's title (mobile overhaul: the range in words)

    @Test func weeksTitleIsTheRangeInWords() {
        let december = day("2026-12-13")
        func title(_ start: String, _ today: DayString) -> String {
            return plain(PlannerFormat.weekRangeTitle(start: day(start), today: today, locale: us))
        }
        #expect(title("2026-12-06", december) == "Dec 6 to 12")
        #expect(title("2026-11-29", december) == "Nov 29 to Dec 5")
        #expect(title("2026-12-28", december) == "Dec 28, 2026 to Jan 3, 2027")
        #expect(title("2027-01-04", december) == "Jan 4 to Jan 10, 2027")
        #expect(PlannerFormat.narrowWeekday(day("2026-12-08"), locale: us) == "T")
        #expect(PlannerFormat.dayNumber(day("2026-12-08"), locale: us) == "8")
    }

    // MARK: Buckets (mobile overhaul: B3, S1, B2)

    @Test func bucketsPagesRunAllThenTheWebsOrder() {
        #expect(BucketsPage.order == [.all, .part(.anytime), .part(.morning), .part(.afternoon), .part(.evening)])
        #expect(BucketsPage.order.map(\.title) == ["All", "Anytime", "Morning", "Afternoon", "Evening"])
        #expect(DayBucket.anytime.nextInDay == .morning)
        #expect(DayBucket.evening.nextInDay == nil)
    }

    /// Today opens on the part it is now; other days, and a remembered All,
    /// open on All.
    @Test func bucketsOpenOnNowOnTodayOnly() {
        #expect(BucketsPage.opening(isToday: true, nowMin: 9 * 60 + 40, prefersAll: false) == .part(.morning))
        #expect(BucketsPage.opening(isToday: true, nowMin: 2 * 60, prefersAll: false) == .part(.evening))
        #expect(BucketsPage.opening(isToday: true, nowMin: 13 * 60, prefersAll: true) == .all)
        #expect(BucketsPage.opening(isToday: false, nowMin: 13 * 60, prefersAll: false) == .all)
    }

    @Test func theNowTickSitsBeforeTheFirstLaterRow() {
        #expect(BucketsPage.nowSlot(startMins: [nil, 570, 600], nowMin: 580) == 2)
        #expect(BucketsPage.nowSlot(startMins: [nil, 570], nowMin: 580) == 2)
        #expect(BucketsPage.nowSlot(startMins: [nil, nil], nowMin: 580) == 2)
        #expect(BucketsPage.nowSlot(startMins: [600], nowMin: 580) == 0)
        #expect(BucketsPage.nowSlot(startMins: [], nowMin: 580) == 0)
    }

    @Test func aPartCountsWhatIsDone() {
        #expect(PlannerFormat.partCount(done: 0, total: 3) == "3")
        #expect(PlannerFormat.partCount(done: 2, total: 5) == "2 of 5")
        #expect(PlannerFormat.partCount(done: 0, total: 0) == "Nothing yet")
        #expect(PlannerFormat.tomorrowLine(day("2026-12-09"), count: 6).hasSuffix(" \u{00B7} 6 things"))
        #expect(PlannerFormat.tomorrowLine(day("2026-12-09"), count: 1).hasSuffix(" \u{00B7} 1 thing"))
    }

    @Test func theCapsuleSaysTheLayoutAndTheScope() {
        #expect(TodayScope.day.title == "Day")
        #expect(TodayScope.week.title == "Week")
        #expect(TodayScope.week.showActionName == "Show week")
        #expect(TodayScope.day.showActionName == "Show day")
        #expect(TodayLayout.list.spokenValue(.week) == "List, week")
        #expect(TodayLayout.buckets.spokenValue(.day) == "Buckets, day")
        #expect(TodayLayout.schedule.spokenValue(.week) == "Schedule, day")
    }

    // MARK: The week's title

    @Test func theTitleNamesTheWeekFromTheUsersWeekStart() {
        func title(_ start: String, _ weekStart: WeekStartDay) -> String {
            return PlannerFormat.weekTitle(start: day(start), today: today, weekStart: weekStart, locale: us)
        }
        // Monday: Oct 19 to 25 holds today.
        #expect(title("2026-10-19", .monday) == "This week")
        #expect(title("2026-10-26", .monday) == "Next week")
        #expect(title("2026-10-12", .monday) == "Last week")
        #expect(title("2026-11-02", .monday) == "Week of Nov 2")
        #expect(title("2026-10-05", .monday) == "Week of Oct 5")
        // Sunday: Oct 18 to 24.
        #expect(title("2026-10-18", .sunday) == "This week")
        #expect(title("2026-10-25", .sunday) == "Next week")
        #expect(title("2026-10-11", .sunday) == "Last week")
        #expect(title("2026-11-01", .sunday) == "Week of Nov 1")
        // Saturday: Oct 17 to 23.
        #expect(title("2026-10-17", .saturday) == "This week")
        #expect(title("2026-10-24", .saturday) == "Next week")
        #expect(title("2026-10-10", .saturday) == "Last week")
        #expect(title("2026-10-31", .saturday) == "Week of Oct 31")
    }

    /// Any day of a week names that week: the title reads the week's start.
    @Test func anyDayOfTheWeekNamesIt() {
        #expect(PlannerFormat.weekTitle(start: day("2026-10-25"), today: today, weekStart: .monday, locale: us)
            == "This week")
        #expect(PlannerFormat.weekTitle(start: day("2026-10-25"), today: today, weekStart: .sunday, locale: us)
            == "Next week")
        #expect(PlannerFormat.weekTitle(start: day("2026-11-05"), today: today, weekStart: .monday, locale: us)
            == "Week of Nov 2")
    }

    /// The year shows when the week starts in another year than today's, as
    /// a day's title does.
    @Test func theTitleTakesTheYearOffTodaysYear() {
        let december = day("2026-12-30")
        #expect(PlannerFormat.weekTitle(start: day("2026-12-28"), today: december, weekStart: .monday, locale: us)
            == "This week")
        #expect(PlannerFormat.weekTitle(start: day("2027-01-04"), today: december, weekStart: .monday, locale: us)
            == "Next week")
        #expect(PlannerFormat.weekTitle(start: day("2027-01-11"), today: december, weekStart: .monday, locale: us)
            == "Week of Jan 11, 2027")
        #expect(PlannerFormat.weekTitle(start: day("2025-12-01"), today: december, weekStart: .monday, locale: us)
            == "Week of Dec 1, 2025")
    }

    // MARK: The week's range

    @Test func theRangeIsTheSystemsIntervalFormat() {
        #expect(range("2026-10-19") == "Oct 19 \u{2013} 25")
        #expect(range("2026-10-26") == "Oct 26 \u{2013} Nov 1")
        #expect(range("2026-10-18") == "Oct 18 \u{2013} 24")
        #expect(range("2026-10-31") == "Oct 31 \u{2013} Nov 6")
    }

    /// With the years when either end is off today's year.
    @Test func theRangeTakesTheYearsOffTodaysYear() {
        let december = day("2026-12-30")
        #expect(range("2026-12-28", today: december) == "Dec 28, 2026 \u{2013} Jan 3, 2027")
        #expect(range("2027-01-04", today: december) == "Jan 4 \u{2013} 10, 2027")
        #expect(range("2026-12-28", today: day("2027-01-06")) == "Dec 28, 2026 \u{2013} Jan 3, 2027")
        #expect(range("2026-12-21", today: december) == "Dec 21 \u{2013} 27")
    }

    @Test func theSubtitleIsTheRangeAndTheLayout() {
        let list = PlannerFormat.weekSubtitle(start: day("2026-10-19"), today: today, layout: .list, locale: us)
        #expect(plain(list) == "Oct 19 \u{2013} 25 \u{00B7} List")
        let buckets = PlannerFormat.weekSubtitle(start: day("2026-10-26"), today: today, layout: .buckets,
                                                 locale: us)
        #expect(plain(buckets) == "Oct 26 \u{2013} Nov 1 \u{00B7} Buckets")
    }

    @Test func theRangeIsSpokenInWords() {
        func spoken(_ start: String, _ today: DayString) -> String {
            return PlannerFormat.spokenWeekRange(start: day(start), today: today, locale: us)
        }
        #expect(spoken("2026-10-19", today) == "October 19 to 25")
        #expect(spoken("2026-10-26", today) == "October 26 to November 1")
        let december = day("2026-12-30")
        #expect(spoken("2026-12-28", december) == "December 28, 2026 to January 3, 2027")
        // A year shared by both ends is said once; two years are both said.
        #expect(spoken("2027-01-04", december) == "January 4 to January 10, 2027")
        #expect(spoken("2027-03-29", december) == "March 29 to April 4, 2027")
        #expect(spoken("2025-12-29", december) == "December 29, 2025 to January 4, 2026")
    }

    // MARK: A day's heading

    @Test func aHeadingIsTheWeekdayAndTheDate() {
        let thursday = day("2026-10-01")
        #expect(PlannerFormat.weekdayName(thursday, locale: us) == "Thursday")
        #expect(PlannerFormat.headingDate(thursday, locale: us) == "Oct 1")
        #expect(PlannerFormat.spokenHeading(thursday, isToday: false, locale: us) == "Thursday, October 1")
        #expect(PlannerFormat.spokenHeading(thursday, isToday: true, locale: us) == "Thursday, October 1, today")
        #expect(PlannerFormat.opensThisDay == "Opens this day")
        #expect(PlannerFormat.nothingPlanned == "Nothing planned.")
    }

    // MARK: E2's title key (2026-12-26)

    /// A relative word and the short date; off those days the weekday and
    /// the date alone, as phone web's mobile-header.tsx words it.
    @Test func theTitleKeyIsARelativeWordOrTheWeekday() {
        let thursday = day("2026-10-01")
        #expect(PlannerFormat.headTitle(selected: thursday, today: thursday, locale: us) == "Today")
        #expect(PlannerFormat.headSubtitle(selected: thursday, today: thursday, locale: us) == "Thu, Oct 1")
        #expect(PlannerFormat.headTitle(selected: thursday, today: day("2026-09-30"), locale: us) == "Tomorrow")
        #expect(PlannerFormat.headTitle(selected: thursday, today: day("2026-10-02"), locale: us) == "Yesterday")
        let far = day("2026-09-20")
        #expect(PlannerFormat.headTitle(selected: thursday, today: far, locale: us) == "Thursday")
        #expect(PlannerFormat.headSubtitle(selected: thursday, today: far, locale: us) == "Oct 1")
    }

    // MARK: Copy

    /// Never an em dash: the range's dash is the system's en dash.
    @Test func noWeekWordHasAnEmDash() {
        let december = day("2026-12-30")
        var words: [String] = [
            PlannerFormat.nothingPlanned, PlannerFormat.nothingMatches, PlannerFormat.opensThisDay,
            PlannerFormat.weekRange(start: day("2026-12-28"), today: december, locale: us),
            PlannerFormat.weekRange(start: day("2026-10-19"), today: today, locale: us),
            PlannerFormat.weekSubtitle(start: day("2026-10-26"), today: today, layout: .list, locale: us),
            PlannerFormat.spokenWeekRange(start: day("2026-12-28"), today: december, locale: us),
            PlannerFormat.weekTitle(start: day("2027-01-11"), today: december, weekStart: .monday, locale: us),
            PlannerFormat.spokenHeading(today, isToday: true, locale: us),
            PlannerFormat.weekRangeTitle(start: day("2026-12-28"), today: december, locale: us),
            DayBucket.evening.caption, DayBucket.afternoon.caption,
        ]
        words += TodayScope.allCases.flatMap { [$0.title, $0.showActionName] }
        words += TodayLayout.allCases.map { $0.spokenValue(.week) }
        for word in words {
            #expect(!word.contains("\u{2014}"), "\(word)")
        }
    }

    #if canImport(UIKit)
    /// Every symbol the capsule's menu draws exists on this iOS (xcode-27
    /// runner only: the shim has no UIKit).
    @Test func everyScopeAndLayoutSymbolExists() {
        for scope in TodayScope.allCases {
            #expect(UIImage(systemName: scope.systemImage) != nil, "\(scope.systemImage)")
        }
        for layout in TodayLayout.allCases {
            #expect(UIImage(systemName: layout.systemImage) != nil, "\(layout.systemImage)")
        }
        for page in BucketsPage.order {
            #expect(UIImage(systemName: page.systemImage) != nil, "\(page.systemImage)")
        }
        #expect(UIImage(systemName: "calendar") != nil)
    }
    #endif
}
