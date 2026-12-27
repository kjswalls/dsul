import Testing
import DsulCore

/// lib/field-day.ts, as tests/unit/field-day.test.ts has it.
@Suite struct FieldDayTests {
    let today = DayString("2026-12-27")!

    @Test func relativeWordsFirst() {
        #expect(fieldDayWord(DayString("2026-12-27")!, today: today) == "Today")
        #expect(fieldDayWord(DayString("2026-12-28")!, today: today) == "Tomorrow")
        #expect(fieldDayWord(DayString("2026-12-26")!, today: today) == "Yesterday")
    }

    @Test func weekdaysWithinSixDaysAcrossAYearEnd() {
        #expect(fieldDayWord(DayString("2026-12-30")!, today: today) == "Wednesday")
        #expect(fieldDayWord(DayString("2027-01-02")!, today: today) == "Saturday")
        #expect(fieldDayWord(DayString("2026-12-21")!, today: today) == "Monday")
    }

    @Test func furtherDaysByMonthAndDay() {
        #expect(fieldDayWord(DayString("2027-01-03")!, today: today) == "Jan 3")
        #expect(fieldDayWord(DayString("2026-12-20")!, today: today) == "Dec 20")
    }
}
