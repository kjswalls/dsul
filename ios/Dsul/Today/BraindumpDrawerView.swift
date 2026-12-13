import DsulCore
import SwiftUI

/// The braindump as a half-height drawer above bar D's field (mobile overhaul
/// phase 3, mock #d-r2 "Drawer", #d-r16 empty). Today's top-left key or a
/// pull up on the field opens it; the field stays live under it, so what is
/// typed lands in view. RootView draws it in the bar's stack, just above the
/// field, so it rides up with the keyboard; its panel runs down behind the
/// field and the tabs.
///
/// Hold a row to drag it onto the day: the drawer sinks to a strip so the day
/// shows, the row lifts under the finger, and the day draws a glowing lime
/// line where it lands (an hour on Schedule, the day on List, a part of day's
/// card on Buckets). A cancelled drag puts the drawer back; a drop leaves the
/// strip, so the row shows where it landed, and a tap on the strip opens the
/// drawer again. A tap on a row opens its sheet. The grabber pulls it down
/// shut (or a strip up open).
struct BraindumpDrawerView: View {
    /// The panel's height above the field: half the screen, less while the
    /// keyboard is up. RootView works it out.
    var height: CGFloat

    @Environment(SamplePlanner.self) private var planner
    @Environment(ScheduleDrag.self) private var drag
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    static let stripHeight: CGFloat = 54
    static let emptyCopy = "Nothing waiting. Anything you type with nowhere to go lands here."

    private var isStrip: Bool { planner.drawer == .strip }

    var body: some View {
        let rows = planner.braindump
        VStack(spacing: 0) {
            // The grabber and the header take the pull and, on a strip, the
            // tap that opens it; the list keeps its own scroll.
            VStack(spacing: 0) {
                grabber
                header(count: rows.count)
            }
            .contentShape(Rectangle())
            .onTapGesture {
                if isStrip { setDrawer(.open) }
            }
            .gesture(pull)
            list(rows)
                // The list stays in the hierarchy as a strip, so a drag that
                // began in it still hears its end; it is only cut to nothing.
                .frame(maxHeight: isStrip ? 0 : .infinity)
                .clipped()
                .accessibilityHidden(isStrip)
        }
        .frame(height: isStrip ? Self.stripHeight : height, alignment: .top)
        .frame(maxWidth: .infinity)
        .background(alignment: .top) { panel }
        // A tap between rows is the drawer's, never the day's under it.
        .contentShape(Rectangle())
        .onGeometryChange(for: CGFloat.self) { proxy in
            proxy.frame(in: .global).minY
        } action: { top in
            drag.drawerTopGlobal = Double(top)
        }
        .onDisappear {
            drag.drawerTopGlobal = .infinity
            // Closed or swapped out mid-drag: `.ended` never reaches a list
            // that is gone, so the drag's hold on fetched data is let go.
            if drag.phase != "idle" { drag.reset() }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Braindump")
        .accessibilityAction(named: isStrip ? "Open" : "Close") {
            setDrawer(isStrip ? .open : .closed)
        }
    }

    /// The panel: the field's face, its top corners rounded, running far
    /// enough down to sit behind the field and the tabs, which draw over it.
    private var panel: some View {
        UnevenRoundedRectangle(topLeadingRadius: 24, topTrailingRadius: 24, style: .continuous)
            .fill(ShellColors.face)
            .overlay(alignment: .top) {
                UnevenRoundedRectangle(topLeadingRadius: 24, topTrailingRadius: 24, style: .continuous)
                    .strokeBorder(ShellColors.hairline, lineWidth: 0.5)
            }
            .shadow(color: .black.opacity(0.10), radius: 16, y: -2)
            .frame(height: (isStrip ? Self.stripHeight : height) + Self.panelReach)
            .padding(.horizontal, -ShellMetrics.bottomRowInset)
            .allowsHitTesting(false)
    }

    /// How far the panel runs under the field and the tabs: past the screen's
    /// bottom edge from wherever the bar sits.
    private static let panelReach: CGFloat = 220

    private var grabber: some View {
        Capsule()
            .fill(Color(.tertiaryLabel))
            .frame(width: 36, height: 5)
            .padding(.top, 8)
            .padding(.bottom, 6)
            .frame(maxWidth: .infinity)
            .contentShape(Rectangle())
            .accessibilityHidden(true)
    }

    private func header(count: Int) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(count > 0 ? "Braindump \u{00B7} \(count)" : "Braindump")
                .font(.headline)
                .foregroundStyle(Color.primary)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 8)
            if count > 0 && !isStrip {
                Text("drag up onto the day")
                    .font(.footnote)
                    .foregroundStyle(Color.secondary)
            }
        }
        .padding(.horizontal, 6)
        .padding(.bottom, 6)
    }

    @ViewBuilder
    private func list(_ rows: [SampleItem]) -> some View {
        if rows.isEmpty {
            Text(Self.emptyCopy)
                .font(.subheadline)
                .foregroundStyle(Color.secondary)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .padding(.horizontal, 6)
                .padding(.top, 4)
        } else {
            List(rows) { item in
                // A tap, not a Button: the long press that lifts the row for
                // the drag stays the system's alone.
                DrawerRow(item: item, onTick: { tick(item.id) })
                    .onTapGesture { planner.open(item.id, day: .selected) }
                    .draggable(containerItemID: item.id)
                    .accessibilityAction { planner.open(item.id, day: .selected) }
                    .accessibilityAction(named: "Mark done") { tick(item.id) }
                    // The drag's VoiceOver way: onto the day shown, as a
                    // drop on List does.
                    .accessibilityAction(named: Text(addLabel)) {
                        withAnimation(reduceMotion ? nil : .snappy) { planner.placeOnDay(item.id, bucket: nil) }
                    }
                    .accessibilityAction(named: "Schedule at 9:00") {
                        planner.schedule(item.id, startMin: 9 * 60)
                    }
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets(top: 0, leading: 6, bottom: 0, trailing: 6))
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .environment(\.defaultMinListRowHeight, ShellMetrics.snugRowHeight)
            .dragContainer(for: ItemRef.self) { ids in
                ids.map { ItemRef(id: $0) }
            }
            .onDragSessionUpdated { session in
                switch session.phase {
                case .initial:
                    let id = session.draggedItemIDs(for: UUID.self).first
                    drag.begin(itemID: id, durationMin: planner.item(id)?.durationMin ?? 30,
                               drawer: planner.drawer)
                    // The drawer sinks to a strip so the day shows.
                    setDrawer(.strip)
                case .active:
                    drag.noteMove()
                case .ended(let operation):
                    drag.note("ended \(operation)")
                    // A drop that landed leaves the strip, so the row shows
                    // where it went; a cancelled or refused one puts the
                    // drawer back. Decided from the operation, not from the
                    // planner: a drop handler can run after this callback.
                    switch operation {
                    case .cancel, .forbidden:
                        if let before = drag.drawerBeforeDrag { setDrawer(before) }
                    default:
                        break
                    }
                    drag.reset()
                default:
                    break
                }
            }
        }
    }

    /// The grabber's pull, on the grabber and the header: down shuts an
    /// open drawer (a strip too), up opens a strip.
    private var pull: some Gesture {
        DragGesture(minimumDistance: 12)
            .onEnded { value in
                let dy = value.translation.height
                guard abs(dy) > abs(value.translation.width), abs(dy) > 30 else { return }
                if dy > 0 {
                    setDrawer(.closed)
                } else if isStrip {
                    setDrawer(.open)
                }
            }
    }

    /// "Add to today", or to the day shown ("Add to Tue, Sep 29").
    private var addLabel: String {
        planner.isOnToday ? "Add to today" : "Add to " + PlannerFormat.shortDate(planner.selectedDay)
    }

    private func tick(_ id: UUID) {
        withAnimation(reduceMotion ? nil : .snappy) { planner.toggle(id) }
    }

    private func setDrawer(_ state: BraindumpDrawer) {
        withAnimation(reduceMotion ? nil : .snappy(duration: 0.3)) { planner.drawer = state }
    }
}

/// A drawer row: the open box and the title, the length on the right. The
/// box ticks; the rest opens (the list's tap). One VoiceOver element.
private struct DrawerRow: View {
    var item: SampleItem
    var onTick: () -> Void

    var body: some View {
        HStack(spacing: 12) {
            TickBox(done: false, habit: item.isHabit)
                .frame(width: 30, height: 30)
                .contentShape(Rectangle())
                .onTapGesture(perform: onTick)
            Text(item.title)
                .font(.subheadline)
                .foregroundStyle(Color.primary)
                .lineLimit(2)
            Spacer(minLength: 8)
            Text("\(item.durationMin)m")
                .font(.footnote.monospacedDigit())
                .foregroundStyle(.secondary)
        }
        // Hit over the row's full height, laid out as before.
        .padding(.vertical, 5)
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text("\(item.title), \(item.durationMin) minutes"))
        .accessibilityAddTraits(.isButton)
        .accessibilityHint("Opens details. Hold to drag onto the day.")
    }
}

/// The desktop's glowing lime drop line (mock #d-r12): where a dragged row
/// will land. Its own element at full strength, glowing by its shadow, never
/// faded through a parent.
struct DropLine: View {
    var inset: CGFloat = 12

    static let thickness: CGFloat = 3

    var body: some View {
        Capsule()
            .fill(Color.accentColor)
            .frame(height: Self.thickness)
            .shadow(color: Color.accentColor, radius: 5)
            .shadow(color: Color.accentColor.opacity(0.6), radius: 10)
            .padding(.horizontal, inset)
            .frame(maxWidth: .infinity, alignment: .leading)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}
