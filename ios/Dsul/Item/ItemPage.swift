import DsulCore
import SwiftUI

/// An item as a full page (mobile overhaul phase 4, mock #d-r19 "An item as a
/// page"), pushed on the stack of the tab that opened it (`OrganizeRoute
/// .item`), from a Today row, the drawer, a block, the peek's Open, a routine's
/// or a project's page, or a subtask on another item's page. The web's is
/// app/item/[id] (the rail's item panel in a page frame).
///
/// It is the item sheet's page (`ItemDetail`, `asPage`): the
/// serif title with its box, the property chips (a container chip's menu leads
/// with Open), the notes, the subtasks and their add row, every edit the sheet
/// makes. The top line says the type, and the name once the title has scrolled
/// under it; the foot (`ItemFoot`, Kirby's F3 and N1) asks about the item over
/// its four moves, where bar D steps aside (RootView). Attachments are not drawn: the phone's payload carries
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

/// The item sheet's chrome or the item page's: in the sheet, the verb bar
/// under the scroll and Close / ⋯ in the toolbar; on a page, the K5 top keys
/// (`pageChrome`) and the foot over the page's bottom edge, the page
/// scrolling under them.
struct SheetOrPageChrome<SheetBar: View, SheetToolbar: ToolbarContent, PageTrailing: View,
                         PageFoot: View>: ViewModifier {
    let asPage: Bool
    let title: String
    /// The page's top line (P1): the type's noun and symbol.
    var line: PageLine? = nil
    let focused: Bool
    /// How far the page's foot reaches up over it.
    let footHeight: CGFloat
    @ViewBuilder let sheetBar: () -> SheetBar
    @ToolbarContentBuilder let sheetToolbar: () -> SheetToolbar
    @ViewBuilder let pageTrailing: () -> PageTrailing
    @ViewBuilder let pageFoot: () -> PageFoot

    func body(content: Content) -> some View {
        if asPage {
            content
                // The last row clears the foot; the page scrolls under them.
                .contentMargins(.bottom, focused ? 0 : footHeight + 8,
                                for: .scrollContent)
                .overlay(alignment: .bottom) {
                    pageFoot()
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
