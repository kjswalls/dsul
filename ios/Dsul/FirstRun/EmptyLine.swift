import DsulCore
import SwiftUI

/// An empty screen (mobile overhaul phase 6, Q1, mock #d-r16 "Q1 One quiet
/// line"): what is empty in plain words, then the one thing to do, as a
/// link. Today's: "Nothing planned." over "Type below, or bring 3 in from
/// Braindump."; the link opens the braindump drawer. With Braindump empty
/// the line is "Type below to add something." and there is no link. No
/// pictures. The field captures to Braindump, as the web's phone field does.
struct EmptyLine: View {
    var headline: String = EmptyLines.nothingPlanned

    @Environment(SamplePlanner.self) private var planner
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let tail = EmptyLines.tail(braindump: planner.braindump.count)
        VStack(alignment: .leading, spacing: 3) {
            Text(headline)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.secondary)
            if let link = tail.link {
                Button {
                    withAnimation(reduceMotion ? nil : .snappy(duration: 0.3)) { planner.drawer = .open }
                } label: {
                    Text("\(tail.lead)\(Text(link).underline().foregroundStyle(Color.primary))\(tail.end)")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.leading)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(headline + " " + tail.lead + link + tail.end)
                .accessibilityHint("Opens Braindump")
            } else {
                Text(tail.lead)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: tail.link == nil ? .combine : .contain)
    }
}

/// Today's day done (mobile overhaul phase 6, mock #d-r16 "Day done"): the
/// serif "That's the day.", the count and what tomorrow holds so far. The
/// relay field glows behind it (`DayDoneGlow`), and the done rows fold under
/// "Done · 9" (ListLayout).
struct DayDoneHeader: View {
    var done: Int
    var tomorrow: Int

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(DayDoneCopy.title)
                .font(.system(.title, design: .serif).weight(.semibold))
                .accessibilityAddTraits(.isHeader)
            Text(DayDoneCopy.countLine(done: done, tomorrow: tomorrow))
                .font(.subheadline)
                .foregroundStyle(.secondary)
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

/// The day done's fold over the done rows, "Done · 9" and a chevron: a tap
/// opens or closes it. Day List, Day Buckets (each page) and their shared
/// open state draw it (mobile overhaul phase 6; R2-1 for Buckets).
struct DayDoneFoldButton: View {
    var done: Int
    @Binding var open: Bool

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Button {
            withAnimation(reduceMotion ? nil : .snappy) { open.toggle() }
        } label: {
            HStack {
                Text(DayDoneCopy.foldTitle(done))
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                Spacer()
                Image(systemName: "chevron.down")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .rotationEffect(.degrees(open ? 180 : 0))
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(RowPressStyle())
        .accessibilityValue(Text(open ? "Expanded" : "Collapsed"))
    }
}

/// The day done's glow: the relay field from the screen's top under frost
/// (the page colour at 74%), fading out under the header. The same field as
/// the sunrise and the desktop's day done aurora; still under Reduce Motion
/// and in Low Power Mode (RelayField's rule). Never takes a touch.
struct DayDoneGlow: View {
    var body: some View {
        ZStack {
            RelayField(focalX: 0.5, focalY: 0.15, pitch: 18, period: 8)
                .blur(radius: 4)
            ShellColors.paper.opacity(0.74)
        }
        .frame(height: 340)
        .mask {
            LinearGradient(stops: [
                .init(color: .black, location: 0),
                .init(color: .black, location: 0.5),
                .init(color: .clear, location: 1),
            ], startPoint: .top, endPoint: .bottom)
        }
        .frame(maxHeight: .infinity, alignment: .top)
        .ignoresSafeArea(edges: .top)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}
