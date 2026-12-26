import SwiftUI

/// Google's G in its four colours, from the web sign-in page's own artwork
/// (app/login/login-page.tsx), in its 24 by 24 box.
struct GoogleMark: View {
    var size: CGFloat = 16

    var body: some View {
        Canvas { gc, canvas in
            gc.scaleBy(x: canvas.width / 24, y: canvas.height / 24)
            for (color, path) in Self.parts { gc.fill(path, with: .color(color)) }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }

    private static func pt(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: x, y: y) }

    private static func rgb(_ r: Double, _ g: Double, _ b: Double) -> Color {
        Color(red: r / 255, green: g / 255, blue: b / 255)
    }

    private static let parts: [(Color, Path)] = [
        (rgb(66, 133, 244), Path { p in
            p.move(to: pt(22.56, 12.25))
            p.addCurve(to: pt(22.36, 10), control1: pt(22.56, 11.47), control2: pt(22.49, 10.72))
            p.addLine(to: pt(12, 10))
            p.addLine(to: pt(12, 14.26))
            p.addLine(to: pt(17.92, 14.26))
            p.addCurve(to: pt(15.71, 17.57), control1: pt(17.66, 15.63), control2: pt(16.88, 16.79))
            p.addLine(to: pt(15.71, 20.34))
            p.addLine(to: pt(19.28, 20.34))
            p.addCurve(to: pt(22.56, 12.25), control1: pt(21.36, 18.42), control2: pt(22.56, 15.6))
            p.closeSubpath()
        }),
        (rgb(52, 168, 83), Path { p in
            p.move(to: pt(12, 23))
            p.addCurve(to: pt(19.28, 20.34), control1: pt(14.97, 23), control2: pt(17.46, 22.02))
            p.addLine(to: pt(15.71, 17.57))
            p.addCurve(to: pt(12, 18.63), control1: pt(14.73, 18.23), control2: pt(13.48, 18.63))
            p.addCurve(to: pt(5.84, 14.1), control1: pt(9.14, 18.63), control2: pt(6.71, 16.7))
            p.addLine(to: pt(2.18, 14.1))
            p.addLine(to: pt(2.18, 16.94))
            p.addCurve(to: pt(12, 23), control1: pt(3.99, 20.53), control2: pt(7.7, 23))
            p.closeSubpath()
        }),
        (rgb(251, 188, 5), Path { p in
            p.move(to: pt(5.84, 14.09))
            p.addCurve(to: pt(5.49, 12), control1: pt(5.62, 13.43), control2: pt(5.49, 12.73))
            p.addCurve(to: pt(5.84, 9.91), control1: pt(5.49, 11.27), control2: pt(5.62, 10.57))
            p.addLine(to: pt(5.84, 7.07))
            p.addLine(to: pt(2.18, 7.07))
            p.addCurve(to: pt(1, 12), control1: pt(1.43, 8.55), control2: pt(1, 10.22))
            p.addCurve(to: pt(2.18, 16.93), control1: pt(1, 13.78), control2: pt(1.43, 15.45))
            p.addLine(to: pt(5.03, 14.71))
            p.addLine(to: pt(5.84, 14.09))
            p.closeSubpath()
        }),
        (rgb(234, 67, 53), Path { p in
            p.move(to: pt(12, 5.38))
            p.addCurve(to: pt(16.21, 7.02), control1: pt(13.62, 5.38), control2: pt(15.06, 5.94))
            p.addLine(to: pt(19.36, 3.87))
            p.addCurve(to: pt(12, 1), control1: pt(17.45, 2.09), control2: pt(14.97, 1))
            p.addCurve(to: pt(2.18, 7.07), control1: pt(7.7, 1), control2: pt(3.99, 3.47))
            p.addLine(to: pt(5.84, 9.91))
            p.addCurve(to: pt(12, 5.38), control1: pt(6.71, 7.31), control2: pt(9.14, 5.38))
            p.closeSubpath()
        }),
    ]
}
