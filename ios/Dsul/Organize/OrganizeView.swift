import DsulCore
import SwiftUI

/// The Organize page, "G2 Today first" (handoffs/organize-g2.md, the
/// owner's pick 2026-12-15): under the K5 keys (back, "Organize", ⋯), a kind
/// track (All, Routines, Goals, Projects, Seasons, icons only, Today's
/// `IconTrack`), then "Moving today" (containers with something on today's
/// list) and "Everything else". Since calm Today (2026-12-15) it is a page,
/// not a sheet-like tab root: the 4-squares key in bar D slides it in over
/// the tab it was opened from, and its back key or a swipe in from the left
/// edge slides it back out (RootView `closeOrganize`). What shows and what it
/// says is `OrganizeModel` (DsulCore `organizeToday`, pinned by OrganizeTests
/// and OrganizeTodayTests); this draws it.
///
/// Each row pushes its container's page (O2, O3: ContainerPage.swift), where
/// it is edited. The ⋯ menu holds New… (O11's create flow: a routine, a
/// season, a goal or a project, each the switches show and the server
/// creates, `organizeCreates`, through a name sheet, CreateSheet.swift; once
/// the sheet has gone the new page is pushed, and VoiceOver hears "Routine
/// created"), then Paused with its count, Item types and, signed in, Trash,
/// each pushing its page. The path is the tab's own: tapping Organize again
/// pops to the page, and a page whose container goes takes itself off it
/// (`OrganizePageHost`), a new one whose create failed included.
///
/// No stack-wide `.tint`: Organize's lime marks (the banner's check, the
/// ticks, the strip, the ring and the timeline's nodes) are
/// `Color.accentColor`, and a stack tint would turn them the label colour.
/// Each control tints itself instead.
struct OrganizeView: View {
    @Environment(SamplePlanner.self) private var planner
    /// The tab's stack, RootView's (phase 4), so a page opened from
    /// anywhere on this tab lands on it.
    @Binding var path: [OrganizeRoute]
    /// The name sheet, while it is up.
    @State private var creating: CreateEdit? = nil
    /// What the sheet made, pushed once it has gone.
    @State private var created: ContainerRef? = nil
    /// Bumped by a tap on Organize's tab while it shows: back to the list.
    var resetSignal: Int = 0
    /// (Calm Today) The list's back key and edge swipe: back to the tab
    /// Organize was opened from (RootView slides it out).
    var onBack: () -> Void = {}

    var body: some View {
        let creates = planner.organizeCreates
        NavigationStack(path: $path) {
            OrganizeList(path: $path, onCreate: { creating = $0 })
                // (Calm Today) A page, not a tab's root: the paper, the K5
                // back key, "Organize" between the keys and the ⋯ key, as a
                // pushed page wears them, and a swipe in from the left edge
                // goes back as one does.
                .scrollContentBackground(.hidden)
                .background(ShellColors.paper)
                .simultaneousGesture(DragGesture(minimumDistance: 20).onEnded { value in
                    if value.startLocation.x < 28, value.translation.width > 80,
                       abs(value.translation.height) < value.translation.width {
                        onBack()
                    }
                })
                .accessibilityAction(.escape, onBack)
                // A refused write's sentence shows here too, as on Today.
                .plannerBanner()
                .navigationTitle("Organize")
                .shellTopChrome {
                    OrganizeBackKey(action: onBack)
                } title: {
                    Text("Organize")
                        .font(.headline)
                        .foregroundStyle(Color.primary)
                        .lineLimit(1)
                        .accessibilityAddTraits(.isHeader)
                } trailing: {
                    OrganizeMoreMenu(creates: creates, rows: planner.organizeMenu,
                                     onCreate: { creating = $0 }, onOpen: { path.append($0) })
                }
                .navigationDestination(for: OrganizeRoute.self) { route in
                    OrganizeDestination(route: route, path: $path)
                }
        }
        .onChange(of: resetSignal) { _, _ in
            path = []
        }
        .sheet(item: $creating, onDismiss: { pushCreated() }) { edit in
            CreateSheet(edit: edit) { created = $0 }
                .environment(planner)
        }
    }

    /// The sheet has gone: the new container's page goes on the stack, over
    /// whatever was there, and VoiceOver hears it once it has settled. One
    /// whose create was already taken back pops itself at once.
    private func pushCreated() {
        guard let ref = created else { return }
        created = nil
        path.append(.container(ref.kind, id: ref.id))
        SettledAnnouncement.post(ContainerEditModel.createdAnnouncement(ref.kind))
    }
}

/// The page's ⋯ key (G2): New… (a submenu of O11's New routine, New
/// season, New goal and New project, each the switches show and the server
/// creates, with the glyph the new one starts with), then Paused with its
/// count, Item types and Trash, each pushing its page. The label colour,
/// never the lime tint; to VoiceOver it is "More".
private struct OrganizeMoreMenu: View {
    let creates: [CreateEdit]
    let rows: [FooterRow]
    let onCreate: (CreateEdit) -> Void
    let onOpen: (OrganizeRoute) -> Void

    var body: some View {
        Menu {
            if !creates.isEmpty {
                CreateMenuItems(edits: creates, onPick: onCreate)
                Divider()
            }
            ForEach(rows) { row in
                Button {
                    onOpen(row.route)
                } label: {
                    Label {
                        Text(row.title)
                        if let trailing = row.trailing { Text(trailing) }
                    } icon: {
                        Image(systemName: row.symbol)
                    }
                }
                .accessibilityLabel(Text(row.spokenLabel))
            }
        } label: {
            PageKeyLabel(systemImage: "ellipsis")
        }
        .menuOrder(.fixed)
        .tint(Color.primary)
        .accessibilityLabel(ContainerEditModel.moreLabel)
    }
}

/// New… as a submenu: O11's create rows, in the page's order.
private struct CreateMenuItems: View {
    let edits: [CreateEdit]
    let onPick: (CreateEdit) -> Void

    var body: some View {
        Menu {
            ForEach(edits) { edit in
                Button {
                    onPick(edit)
                } label: {
                    Label(edit.title, systemImage: ContainerEditModel.createSymbol(edit))
                }
            }
        } label: {
            Label(OrganizeModel.newMenuTitle, systemImage: "plus")
        }
        .menuOrder(.fixed)
    }
}

/// (Calm Today) Organize's K5 back key: back to the tab it was opened from.
/// The page is a tab's root, so `dismiss` has nothing to pop; RootView does.
private struct OrganizeBackKey: View {
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            FrostKeyLabel {
                Image(systemName: "chevron.left")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Color.primary)
            }
        }
        .buttonStyle(PressScaleStyle(scale: 0.94))
        .accessibilityLabel("Back")
        .accessibilityShowsLargeContentViewer {
            Label("Back", systemImage: "chevron.left")
        }
    }
}

/// One stop on the kind track: All, or one kind.
enum OrganizeTrackStop: Hashable {
    case all
    case kind(OrganizeKind)

    var kind: OrganizeKind? {
        if case .kind(let kind) = self { return kind }
        return nil
    }
}

/// The page itself: a spinner (or why the first fetch failed) until the
/// planner has loaded, then the kind track, "Moving today", "Everything
/// else" and the quiet rows. Signed in, a pull refreshes it, as on Today.
struct OrganizeList: View {
    /// The tab's stack.
    @Binding var path: [OrganizeRoute]
    /// The empty state's New… pick (the name sheet is OrganizeView's).
    var onCreate: (CreateEdit) -> Void = { _ in }

    @Environment(SamplePlanner.self) private var planner
    /// The track's stop; All until picked. A kind that leaves the page puts
    /// it back to All.
    @State private var stop: OrganizeTrackStop = .all

    var body: some View {
        List {
            switch planner.organize {
            case .loading, .failed:
                // PlannerLoadingRow reads the error off the planner itself,
                // the same `loadError` the model's `.failed` came from.
                Section {
                    PlannerLoadingRow(loadingText: OrganizeModel.loadingText, slowText: "Still fetching your planner\u{2026}")
                }
            case .list(let page):
                let current: OrganizeTrackStop = page.kinds.contains { OrganizeTrackStop.kind($0) == stop } ? stop : .all
                if !page.kinds.isEmpty {
                    Section {
                        IconTrack(items: trackItems(page.kinds), selection: Binding(
                            get: { current }, set: { stop = $0 }), label: OrganizeModel.trackLabel)
                            .listRowBackground(Color.clear)
                            .listRowSeparator(.hidden)
                            .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
                    }
                }
                ForEach(page.groups(current.kind)) { group in
                    Section {
                        ForEach(group.rows) { row in
                            OrganizeTodayLinkRow(row: row)
                        }
                    } header: {
                        OrganizeGroupHeader(group: group)
                    }
                }
                if let nothingYet = page.nothingYet {
                    Section {
                        OrganizeNoteRow(note: nothingYet)
                        let creates = planner.organizeCreates
                        if nothingYet.title == OrganizeModel.nothingYetTitle, !creates.isEmpty {
                            CreateMenuItems(edits: creates, onPick: onCreate)
                                .font(.subheadline)
                                .tint(Color.primary)
                        }
                    }
                }
                if let switchedOff = page.switchedOff {
                    Section {
                        OrganizeNoteRow(note: switchedOff)
                    }
                }
            }
        }
        .listStyle(.insetGrouped)
        .modifier(LiveRefresh(planner: planner))
    }

    /// All, then each kind on the page, with its plural and its glyph.
    private func trackItems(_ kinds: [OrganizeKind]) -> [IconTrackItem<OrganizeTrackStop>] {
        return [IconTrackItem(id: .all, title: OrganizeModel.allKindsTitle, systemImage: "line.3.horizontal")]
            + kinds.map { kind in
                IconTrackItem(id: .kind(kind), title: OrganizeModel.pluralNoun(kind),
                              systemImage: OrganizeModel.trackSymbol(kind))
            }
    }
}

/// A row on the page: the tile, the name in `.subheadline`, its second line
/// in `.footnote`, the trail, and the chevron; it pushes the container's page.
private struct OrganizeTodayLinkRow: View {
    let row: OrganizeRow

    var body: some View {
        NavigationLink(value: row.route) {
            TileRow(symbol: row.symbol, color: row.accent.color, title: row.title, subtitle: row.subtitle,
                    trailing: row.trailing, spokenLabel: row.spokenLabel, dense: true)
        }
        .accessibilityHint(Text(row.hint))
    }
}

/// "Moving today" and its count, "Everything else" and its count, in
/// `.caption`, sentence case, the title `.primary` and the count
/// `.secondary`. One header element to VoiceOver.
private struct OrganizeGroupHeader: View {
    var group: OrganizeGroup

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(group.title)
                .font(.caption.weight(.semibold))
                .foregroundStyle(Color.primary)
            Spacer(minLength: 8)
            Text(group.count)
                .font(.caption.monospacedDigit())
                .foregroundStyle(Color.secondary)
        }
        .textCase(nil)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(group.spokenLabel))
        .accessibilityAddTraits(.isHeader)
    }
}

/// A quiet row: "Nothing to organize yet." or "Organize is switched off.", with its
/// second line under it. Secondary throughout; it says why, it asks nothing.
private struct OrganizeNoteRow: View {
    var note: OrganizeNote

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(note.title)
                .font(.body)
                .foregroundStyle(Color.secondary)
            if let detail = note.detail {
                Text(detail)
                    .font(.subheadline)
                    .foregroundStyle(Color.secondary)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 3)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(note.spokenLabel))
    }
}
