import DsulCore
import SwiftUI

/// The Schedule layout: the Anytime band above the hours and the grid, which
/// takes a braindump row dragged up from the drawer (RootView's, above bar D's
/// field) onto an hour. Today, once done, "That's the day." sits over the
/// hours (mobile overhaul R2-1). See memory/plans/ios-app.md.
///
/// The day is laid out here, once per change (`daySchedule(on:fieldWidth:)`),
/// and handed down as a value. This body never reads the drag: only the
/// grid's drag layer and the autoscroll switch do, so a ghost step re-renders
/// those two and derives nothing (design §5.1, "What reads what").
struct ScheduleView: View {
    var showProbe: Bool
    /// Minutes after midnight on today's clock, from TodayView's
    /// `TimelineView`; the now marker draws it on today only.
    var nowMin: Int

    @Environment(SamplePlanner.self) private var planner
    /// The app's one drag state, shared with the drawer (RootView makes it).
    @Environment(ScheduleDrag.self) private var drag
    @State private var position = ScrollPosition(edge: .top)
    @State private var autoscroller = EdgeAutoscroller()
    /// The grid right of the gutter, as last measured: what the overlap pass
    /// lays the blocks out on. Nil until the first layout, when no block draws.
    @State private var fieldWidth: Double?

    var body: some View {
        let drawerOpen = planner.drawer == .open
        let day = planner.daySchedule(on: planner.selectedDay, fieldWidth: fieldWidth)
        // (R2-1) Today's day done (lib/day-done.ts), as Day List shows it.
        let dayDone = planner.isOnToday ? planner.dayDone : nil
        VStack(spacing: 0) {
            // The day done over the hours: "That's the day." and the count,
            // over the relay field's glow. The blocks stay on the grid, where
            // each already shows done; nothing folds on a timeline.
            if let dayDone {
                DayDoneHeader(done: dayDone.done, tomorrow: dayDone.tomorrow)
                    .padding(.horizontal, 16)
                    .padding(.top, 6)
                    .padding(.bottom, 10)
            }
            // Leftovers on Today, above Anytime as on the web. Three rows,
            // then they scroll, so the hours keep their room; the caption
            // alone while the braindump drawer is open, as the band shows its
            // header alone.
            if planner.showsGhostFold {
                GhostFold(host: .card, rowCap: 3, rowsHidden: drawerOpen)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 6)
            }
            AnytimeBand(schedule: day, sheetUp: drawerOpen)
            ScheduleGrid(position: $position, day: day, nowMin: planner.isOnToday ? nowMin : nil,
                         fieldWidth: $fieldWidth)
                // Signed in, before the first fetch lands: the spinner, or why
                // it failed with a retry. The grid has no pull to refresh (its
                // drag owns the gestures), and an empty grid alone reads as a
                // day with nothing planned. The sample starts loaded, so it
                // never shows.
                .overlay(alignment: .top) {
                    if !planner.hasLoaded {
                        PlannerLoadingRow()
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(12)
                            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                            .padding(.horizontal, 12)
                            .padding(.top, 4)
                    }
                }
        }
        .modifier(DayDoneBackground(on: dayDone != nil))
        .background {
            AutoscrollSwitch(drag: drag, autoscroller: autoscroller)
        }
        .overlay(alignment: .top) {
            if showProbe {
                // "Load 40 blocks" is sample only: its blocks exist nowhere
                // on the server.
                DragProbeHUD(drawer: planner.drawer, onStress: planner.isLive ? nil : { planner.stress() })
                    .padding(.horizontal, 12)
            }
        }
        .onAppear {
            autoscroller.onTick = { dt in tick(dt: dt) }
        }
        .onDisappear {
            autoscroller.stop()
            // The drag itself belongs to the drawer, which ends it; only the
            // ghost this grid drew goes with the grid.
            drag.clearGhost()
        }
    }

    /// One autoscroll frame. Only the bottom edge, the one the drawer covers;
    /// the top edge is left to the system's own drag autoscroll.
    private func tick(dt: Double) {
        guard let contentY = drag.contentY else { return }
        let fingerY = contentY - drag.offsetY
        let covered = max(0, drag.viewportBottomGlobal - drag.drawerTopGlobal)
        let visibleBottom = drag.viewportH - covered
        let step = autoscrollStep(fingerY: fingerY, visibleTop: 0, visibleBottom: visibleBottom, dt: dt)
        guard step > 0 else { return }
        let newY = clampScrollOffset(drag.offsetY + step, contentH: drag.contentH, viewportH: drag.viewportH)
        let moved = newY - drag.offsetY
        guard moved > 0 else { return }
        position.scrollTo(y: newY)
        drag.offsetY = newY
        drag.autoscrollSteps += 1
        // The drop callbacks may not fire while the finger is still, so the
        // ghost follows the scroll here.
        drag.setContentY(contentY + moved)
    }
}

/// Starts the bottom-edge autoscroll while a drag hovers over the grid, and
/// stops it when the drag leaves. Its own view, so the drag's every step
/// re-renders only this empty one, never ScheduleView's derive.
private struct AutoscrollSwitch: View {
    let drag: ScheduleDrag
    let autoscroller: EdgeAutoscroller

    var body: some View {
        Color.clear
            .allowsHitTesting(false)
            .accessibilityHidden(true)
            .onChange(of: drag.contentY != nil) { _, hovering in
                if hovering { autoscroller.start() } else { autoscroller.stop() }
            }
    }
}
