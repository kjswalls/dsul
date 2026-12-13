import SwiftUI

enum AppTab: Hashable, CaseIterable, Identifiable {
    case today, ask, organize, search

    var id: Self { self }

    var title: String {
        switch self {
        case .today: "Today"
        case .ask: "Ask"
        case .organize: "Organize"
        case .search: "Search"
        }
    }

    var systemImage: String {
        switch self {
        case .today: "sun.max"
        case .ask: "sparkles"
        case .organize: "square.grid.2x2"
        case .search: "magnifyingglass"
        }
    }

    /// The tabs bar D shows. With no model connected the phone stays quiet:
    /// Today, Organize and Search, centered (the spec's Shell table). `nil`
    /// is "not known", which keeps Ask: the phone has no way to ask yet (the
    /// web's gate, `GET /api/ai/connection`, takes a browser session, and
    /// `/api/app/planner` doesn't carry it).
    static func shown(modelConnected: Bool?) -> [AppTab] {
        modelConnected == false ? [.today, .organize, .search] : [.today, .ask, .organize, .search]
    }
}

/// Bar D's four (or three) label-less icon tabs, the current one on a soft
/// plate (mock #d-r17). A tap on the current tab calls `onReselect`, which
/// takes that tab back to its start, as the system tab bar did.
struct ShellTabs: View {
    var tabs: [AppTab]
    @Binding var selection: AppTab
    var onReselect: (AppTab) -> Void

    @Namespace private var plate

    var body: some View {
        HStack(spacing: tabs.count < 4 ? 34 : 0) {
            ForEach(tabs) { tab in
                button(tab)
                    .frame(maxWidth: tabs.count < 4 ? nil : .infinity)
            }
        }
        .padding(.horizontal, 14)
        .frame(maxWidth: .infinity)
        .sensoryFeedback(.selection, trigger: selection)
    }

    private func button(_ tab: AppTab) -> some View {
        let current = tab == selection
        return Button {
            if current {
                onReselect(tab)
            } else {
                withAnimation(.snappy(duration: 0.25)) { selection = tab }
            }
        } label: {
            Image(systemName: tab.systemImage)
                .font(.system(size: 19, weight: .medium))
                .foregroundStyle(current ? Color.primary : Color.secondary)
                .frame(width: ShellMetrics.tabWidth, height: ShellMetrics.tabHeight)
                .background {
                    if current {
                        RoundedRectangle(cornerRadius: ShellMetrics.tabCorner, style: .continuous)
                            .fill(ShellColors.well)
                            .matchedGeometryEffect(id: "plate", in: plate)
                    }
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(PressScaleStyle(scale: 0.94))
        .accessibilityLabel(tab.title)
        .accessibilityAddTraits(current ? .isSelected : [])
        // The icons don't grow with Dynamic Type (the bar is a fixed
        // height); a long press shows the tab's icon and name large.
        .accessibilityShowsLargeContentViewer {
            Label(tab.title, systemImage: tab.systemImage)
        }
    }
}

/// Bar D's field: 50pt tall with 16pt continuous corners, floating over the
/// tabs (mock #d-r3 "Squared", #d-r17). On the left a plain grey key with 9pt
/// corners; on the right, once something is typed, the square ↵ keycap on its
/// lime skirt. A real field, so typing happens in place and the bar rides up
/// with the keyboard.
struct ShellField: View {
    enum Mode {
        /// What's typed goes to the braindump, as the capture sheet does.
        /// The + key opens that sheet, today's capture.
        case capture
        /// Search's query; the key is the magnifier.
        case search
    }

    var mode: Mode
    @Binding var text: String
    var focused: FocusState<Bool>.Binding
    var onLeftKey: () -> Void
    var onSubmit: () -> Void

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: ShellMetrics.fieldCorner, style: .continuous)
        HStack(spacing: 6) {
            Button(action: onLeftKey) {
                Image(systemName: mode == .capture ? "plus" : "magnifyingglass")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Color.primary)
                    .frame(width: 36, height: 36)
                    .background(RoundedRectangle(cornerRadius: ShellMetrics.innerKeyCorner, style: .continuous)
                        .fill(ShellColors.well))
                    .contentShape(Rectangle())
            }
            .buttonStyle(PressScaleStyle(scale: 0.92))
            .accessibilityLabel(mode == .capture ? "Capture a thought" : "Search")
            .accessibilityHint(mode == .capture ? "Opens the capture sheet" : "")

            TextField(mode == .capture ? "Get it out of your head" : "Search", text: $text)
                .font(.callout)
                .focused(focused)
                .submitLabel(mode == .capture ? .return : .search)
                .onSubmit(onSubmit)
                .padding(.leading, 4)
                .frame(maxHeight: .infinity)
                .accessibilityLabel(mode == .capture ? "Capture" : "Search")

            if !text.isEmpty {
                switch mode {
                case .capture:
                    ReturnKeycap(action: onSubmit)
                        .transition(.scale(scale: 0.8).combined(with: .opacity))
                case .search:
                    Button {
                        text = ""
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .font(.system(size: 17))
                            .foregroundStyle(Color.secondary)
                            .frame(width: 36, height: 36)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Clear search")
                }
            }
        }
        .padding(.horizontal, ShellMetrics.fieldInset)
        // The field is 50pt; past the largest non-accessibility size its
        // text would clip, so it stops growing there.
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .frame(height: ShellMetrics.fieldHeight)
        .background(shape.fill(ShellColors.face).shadow(color: .black.opacity(0.08), radius: 9, y: 6))
        .overlay(shape.strokeBorder(ShellColors.hairline, lineWidth: 0.5))
        .animation(.snappy(duration: 0.2), value: text.isEmpty)
    }
}

/// The ↵ keycap (mock #d-r2, K5 "Square keycap"): desktop's keycap, a paper
/// face ringed in lime with a lime skirt under it, corners nested with the
/// field's. The lime is the key's own, never faded through a parent.
struct ReturnKeycap: View {
    var action: () -> Void

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: ShellMetrics.innerKeyCorner, style: .continuous)
        Button(action: action) {
            Image(systemName: "return")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Color.primary)
                .frame(width: 40, height: 34)
                .background {
                    ZStack {
                        shape.fill(Color.accentColor).offset(y: 2)
                        shape.fill(ShellColors.face)
                        shape.fill(LinearGradient(colors: [.clear, .black.opacity(0.04)],
                                                  startPoint: .top, endPoint: .bottom))
                        shape.strokeBorder(Color.accentColor.mix(with: ShellColors.face, by: 0.4), lineWidth: 1)
                    }
                    .shadow(color: .black.opacity(0.08), radius: 3, y: 3)
                }
                .padding(.bottom, 2)
                .contentShape(Rectangle())
        }
        .buttonStyle(PressScaleStyle(scale: 0.92))
        .accessibilityLabel("Add")
    }
}
