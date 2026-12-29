import DsulCore
import SwiftUI

/// An item as a full page (mobile overhaul phase 4, mock #d-r19 "An item as a
/// page"), pushed on the stack of the tab that opened it (`OrganizeRoute
/// .item`), from a Today row, the drawer, a block, the peek's Open, a routine's
/// or a project's page, or a subtask on another item's page. The web's is
/// app/item/[id] (the rail's item panel in a page frame).
///
/// It is the item sheet's page (`ItemDetail`, `asPage`): the kind chip, the
/// serif title with its box, the property chips (a container chip's menu leads
/// with Open), the notes, the subtasks and their add row, every edit the sheet
/// makes. The K5 back key and ⋯ sit at the top, and the V2 foot keys
/// (Tomorrow, Braindump, Pick a day, Skip) at the foot, where bar D steps
/// aside (RootView). Attachments are not drawn: the phone's payload carries
/// none yet.
struct ItemPageView: View {
    let id: UUID
    let day: SheetDay
    @Binding var path: [OrganizeRoute]

    @Environment(SamplePlanner.self) private var planner
    /// The page's own sheets (day pickers, Remind, Time, Repeat).
    @State private var editor: SheetEditor? = nil

    var body: some View {
        ItemDetail(id: id, day: day, isRoot: false, asPage: true,
                   onOpen: { child in path.append(.item(child, day: day)) },
                   onGone: { path.removeAll { planner.isGone($0) } },
                   editor: $editor, detent: .constant(.large))
            .modifier(ItemEditorSheets(day: day, editor: $editor))
    }
}

/// The item page's kind chip ("Task"): a gray square and the type's noun, as
/// the desktop panel's chip. Read-only on the phone, which can't change an
/// item's type.
struct KindChip: View {
    let label: String
    let spoken: String

    @ScaledMetric(relativeTo: .subheadline) private var mark: CGFloat = 8

    var body: some View {
        HStack(spacing: 6) {
            RoundedRectangle(cornerRadius: 2, style: .continuous)
                .fill(Color.secondary)
                .frame(width: mark, height: mark)
            Text(label)
                .font(.subheadline.weight(.medium))
                .foregroundStyle(Color.primary)
                .lineLimit(1)
        }
        .chipBackground()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(spoken))
    }
}

/// The item sheet's chrome or the item page's: in the sheet, the verb bar
/// under the scroll and Close / ⋯ in the toolbar; on a page, the K5 top keys
/// (`pageChrome`) and the V2 foot keys over the page's bottom edge, the page
/// scrolling under them.
struct SheetOrPageChrome<SheetBar: View, SheetToolbar: ToolbarContent, PageTrailing: View,
                         PageFoot: View>: ViewModifier {
    let asPage: Bool
    let title: String
    /// The page's top line (P1): the type's noun and symbol.
    var line: PageLine? = nil
    let focused: Bool
    @ViewBuilder let sheetBar: () -> SheetBar
    @ToolbarContentBuilder let sheetToolbar: () -> SheetToolbar
    @ViewBuilder let pageTrailing: () -> PageTrailing
    @ViewBuilder let pageFoot: () -> PageFoot

    func body(content: Content) -> some View {
        if asPage {
            content
                // The last row clears the keys; the page scrolls under them.
                .contentMargins(.bottom, focused ? 0 : FootKeyRow.height + FootKeyRow.inset + 12,
                                for: .scrollContent)
                .overlay(alignment: .bottom) {
                    pageFoot()
                        .ignoresSafeArea(.container, edges: .bottom)
                }
                .pageChrome(line: line, trailing: pageTrailing)
        } else {
            content
                .safeAreaBar(edge: .bottom) {
                    sheetBar()
                }
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    sheetToolbar()
                }
        }
    }
}
