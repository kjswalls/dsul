import Accessibility
import AuthenticationServices
import DsulCore
import SwiftUI

/// Signed out: Google, Apple, an emailed link, or the sample day, laid out as
/// phone web's sign-in is (app/login/login-page.tsx; Kirby's picks,
/// 2026-12-23): the dot with eyes, a headline, one tap first, then the email,
/// all on flat frosted keys, with the relay tiles only at the screen's rim and
/// the wordmark at the foot. The one lime mark is Continue's ↵, lit once there
/// is an address to send to.
///
/// Google opens in `ASWebAuthenticationSession` (SwiftUI's
/// `webAuthenticationSession`), ephemeral, so no Safari cookie signs in a
/// different account behind the user's back. GoTrue sends the sheet to
/// https://do.dsul.app/auth/ios, which 302s the code to
/// `app.dsul.ios://auth/callback`, and the session catches its own scheme.
///
/// Apple's key is Google's twin, as Apple asks (no less prominent, the logo
/// and "Continue with Apple"), and opens Apple's own sheet through SwiftUI's
/// `authorizationController`, with no browser and no redirect: it hands back
/// an identity token, which AuthStore sends to GoTrue's id_token grant with
/// the attempt's nonce. AppleAuthorization turns the framework's types into
/// AuthStore's; it, this view and DeleteAccountSheet (Apple's sheet again, for
/// a code the server revokes with) are the only app files that import
/// AuthenticationServices (memory/plans/ios-app.md, "Sign in with Apple").
///
/// The emailed link comes back through the same page from Mail, Safari or
/// another app's browser, so the app registers the scheme (project.yml) and
/// DsulApp hands it to `AuthStore.handleOpenURL`. After a send this screen says
/// "Check your email" until the link signs in or the user starts over.
///
/// VoiceOver hears the message line (`AuthStore.message`) when the screen
/// appears with one and whenever a new one arrives: a deletion's done line,
/// the signed-out line, a failed sign-in. The screen swap that brings most of
/// them moves VoiceOver to the headline and never reads the line, and Apple
/// asks that a deletion say it is done.
struct SignInView: View {
    @Environment(AuthStore.self) private var auth
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession
    @Environment(\.authorizationController) private var authorizationController
    @State private var headline = LoginHeadlines.pick()
    @State private var email = ""
    @FocusState private var emailFocused: Bool
    @ScaledMetric(relativeTo: .title) private var headlineSize: CGFloat = 27

    private var isSigningIn: Bool { auth.state == .signingIn }
    private var isBusy: Bool { isSigningIn || auth.isSendingEmail }
    private var hasAddress: Bool { !email.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    // Scrolls only when the screen doesn't fit (the largest title size, or the
    // keyboard over the email field on a small phone). Otherwise the Spacers
    // fill the height and nothing bounces.
    var body: some View {
        GeometryReader { proxy in
            ScrollView {
                screen
                    .frame(maxWidth: .infinity, minHeight: proxy.size.height)
            }
            .scrollBounceBehavior(.basedOnSize)
            .scrollDismissesKeyboard(.interactively)
        }
        .background { SignInTiles() }
        .tint(Color.primary)
        .onChange(of: auth.message, initial: true) { _, message in
            if let message { announceSettled(message) }
        }
    }

    /// Says `message` to VoiceOver once the screen has settled: said at once,
    /// the focus move that comes with the screen (or the sheet closing over
    /// it) would cut it off. Not said if a newer line has replaced it by then.
    private func announceSettled(_ message: String) {
        let store = auth
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(600))
            guard store.message == message else { return }
            AccessibilityNotification.Announcement(AttributedString(message)).post()
        }
    }

    private var screen: some View {
        VStack(spacing: 0) {
            Spacer(minLength: 24)
            VStack(spacing: 28) {
                Mascot(size: 60)
                if let address = auth.emailSent {
                    checkYourEmail(address)
                } else {
                    title(headline)
                    choices
                }
            }
            .frame(maxWidth: 340)
            Spacer(minLength: 24)
            foot
        }
        .padding(.horizontal, 24)
        .padding(.bottom, 12)
    }

    private func title(_ words: String) -> some View {
        Text(words)
            .font(.system(size: headlineSize, weight: .semibold))
            .tracking(-0.8)
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityAddTraits(.isHeader)
    }

    /// The line under the title: a failure, a deletion's done line.
    @ViewBuilder private var messageLine: some View {
        if let message = auth.message {
            Text(message)
                .font(.footnote)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var choices: some View {
        VStack(spacing: 12) {
            messageLine
            googleKey
            appleKey
            Text("or")
                .font(.footnote)
                .foregroundStyle(.secondary)
            emailField
            continueKey
            Button("Try with sample data") {
                auth.enterSample()
            }
            .font(.footnote)
            .foregroundStyle(.secondary)
            .buttonStyle(.plain)
            .frame(minHeight: 44)
            .disabled(isBusy)
        }
        // The keys keep to one line, so this stack stops growing here; the
        // title above keeps scaling.
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
    }

    private var googleKey: some View {
        let busy = isSigningIn && !auth.isSigningInWithApple
        return Button(action: signInWithGoogle) {
            SignInKeyLabel(words: busy ? "Signing in\u{2026}" : "Continue with Google", busy: busy) {
                GoogleMark(size: 16)
            }
        }
        .buttonStyle(PressScaleStyle(scale: 0.98))
        .disabled(isBusy)
    }

    private var appleKey: some View {
        let busy = isSigningIn && auth.isSigningInWithApple
        return Button(action: signInWithApple) {
            SignInKeyLabel(words: busy ? "Signing in\u{2026}" : "Continue with Apple", busy: busy) {
                Image(systemName: "apple.logo")
                    .font(.system(size: 17))
            }
        }
        .buttonStyle(PressScaleStyle(scale: 0.98))
        .disabled(isBusy)
    }

    private var emailField: some View {
        TextField("Email address", text: $email, prompt: Text(verbatim: "you@example.com"))
            .font(.subheadline)
            .textContentType(.emailAddress)
            .keyboardType(.emailAddress)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .submitLabel(.send)
            .focused($emailFocused)
            .onSubmit { if hasAddress { send(to: email) } }
            .padding(.horizontal, 14)
            .frame(minHeight: SignInKeyLabel<EmptyView>.height)
            .background(SignInFace(lit: emailFocused))
            .disabled(isBusy)
    }

    private var continueKey: some View {
        Button {
            send(to: email)
        } label: {
            SignInKeyLabel(words: auth.isSendingEmail ? "Sending\u{2026}" : "Continue", weight: .semibold,
                           busy: false, muted: !hasAddress) {
                EmptyView()
            }
            .overlay(alignment: .trailing) {
                ReadyReturn(ready: hasAddress && !isBusy)
                    .padding(.trailing, 12)
            }
        }
        .buttonStyle(PressScaleStyle(scale: 0.98))
        .disabled(isBusy || !hasAddress)
        .accessibilityHint("Emails you a sign-in link")
    }

    private func checkYourEmail(_ address: String) -> some View {
        VStack(spacing: 12) {
            title("Check your email.")
            Text("We sent a link to \(address). Open it on this iPhone in the next few minutes.")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
            messageLine
            Button {
                send(to: address)
            } label: {
                SignInKeyLabel(words: isSigningIn ? "Signing in\u{2026}"
                                   : auth.isSendingEmail ? "Sending\u{2026}" : "Send again", busy: isBusy) {
                    EmptyView()
                }
            }
            .buttonStyle(PressScaleStyle(scale: 0.98))
            .disabled(isBusy)
            .padding(.top, 8)
            Button("Use a different email") {
                auth.useDifferentEmail()
                email = ""
                emailFocused = true
            }
            .font(.footnote)
            .foregroundStyle(.secondary)
            .buttonStyle(.plain)
            .frame(minHeight: 44)
            .disabled(isBusy)
        }
        .dynamicTypeSize(...DynamicTypeSize.accessibility3)
    }

    /// The phone's signature: the wordmark and its line.
    private var foot: some View {
        VStack(spacing: 4) {
            HStack(alignment: .lastTextBaseline, spacing: 1.5) {
                Text("dsul")
                    .font(.system(size: 13, weight: .semibold))
                    .tracking(-0.13)
                RoundedRectangle(cornerRadius: 0.8)
                    .fill(Color.accentColor)
                    .frame(width: 3.5, height: 3.5)
            }
            Text("vin sold separately")
                .font(.system(size: 11.5))
                .foregroundStyle(.secondary)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("dsul, vin sold separately")
    }

    private func send(to address: String) {
        emailFocused = false
        let store = auth
        Task {
            await store.sendEmailLink(to: address)
        }
    }

    private func signInWithGoogle() {
        emailFocused = false
        let store = auth
        let session = webAuthenticationSession
        Task {
            await store.signInWithGoogle { url in
                do {
                    return try await session.authenticate(
                        using: url,
                        callback: .customScheme(GoTrue.callbackScheme),
                        preferredBrowserSession: .ephemeral,
                        additionalHeaderFields: [:]
                    )
                } catch let error as ASWebAuthenticationSessionError where error.code == .canceledLogin {
                    throw CancellationError()
                }
            }
        }
    }

    /// Apple's sheet, then the token to AuthStore. A nil nonce is an attempt
    /// AuthStore refused (one is already running), so nothing opens.
    private func signInWithApple() {
        guard let hashedNonce = auth.beginAppleSignIn() else { return }
        let request = ASAuthorizationAppleIDProvider().createRequest()
        AppleAuthorization.configure(request, hashedNonce: hashedNonce)
        let store = auth
        let controller = authorizationController
        Task {
            let outcome: AppleSignInOutcome
            do {
                let result = try await controller.performRequest(request)
                if case .appleID(let credential) = result {
                    outcome = AppleAuthorization.outcome(credential: credential)
                } else {
                    outcome = .failed
                }
            } catch {
                outcome = AppleAuthorization.outcome(error: error)
            }
            await store.finishAppleSignIn(outcome)
        }
    }
}

/// A sign-in key's face: flat and frosted, white at half strength in light
/// and barely there in dark (login-page.tsx `FROST_FACE`), with a hairline.
private struct SignInFace: View {
    /// The email field with the caret: the app's ink hairline.
    var lit = false

    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)
        ZStack {
            shape.fill(.ultraThinMaterial)
            shape.fill(Color.white.opacity(colorScheme == .dark ? 0.055 : 0.5))
            shape.strokeBorder(lit ? Color.primary.opacity(0.6) : ShellColors.frostRim, lineWidth: lit ? 1 : 0.5)
        }
    }
}

/// A sign-in key: 48pt, its mark and its words centred.
private struct SignInKeyLabel<Mark: View>: View {
    static var height: CGFloat { 48 }

    var words: String
    var weight: Font.Weight = .medium
    var busy: Bool
    var muted = false
    @ViewBuilder var mark: Mark

    var body: some View {
        HStack(spacing: 10) {
            if busy {
                ProgressView().controlSize(.small)
            } else {
                mark
            }
            Text(words)
                .font(.subheadline.weight(weight))
                .lineLimit(1)
                .minimumScaleFactor(0.7)
        }
        .foregroundStyle(muted ? Color.secondary : Color.primary)
        .padding(.horizontal, 14)
        .frame(maxWidth: .infinity, minHeight: Self.height)
        .background(SignInFace())
        .contentShape(Rectangle())
    }
}

/// Continue's small ↵: grey until there is an address, then lime. Its own
/// element, so nothing above it fades it.
private struct ReadyReturn: View {
    var ready: Bool

    var body: some View {
        Image(systemName: "return")
            .font(.system(size: 10, weight: .bold))
            .foregroundStyle(ready ? Color.black : Color.secondary)
            .padding(.horizontal, 6)
            .padding(.vertical, 4)
            .background(RoundedRectangle(cornerRadius: 5, style: .continuous)
                .fill(ready ? Color.accentColor : Color.primary.opacity(0.1)))
            .accessibilityHidden(true)
    }
}

/// The relay tiles, at the screen's rim only: the middle is clear out to 62%
/// of an ellipse (85% of the width by 62% of the height, login-page.tsx).
private struct SignInTiles: View {
    var body: some View {
        GeometryReader { proxy in
            RelayField(focalX: 0.5, focalY: 0.5, pitch: 30, period: 3.2, level: 0.85)
                .mask {
                    EllipticalGradient(stops: [
                        .init(color: .clear, location: 0),
                        .init(color: .clear, location: 0.62),
                        .init(color: .black, location: 1),
                    ], center: .center, startRadiusFraction: 0, endRadiusFraction: 0.5)
                        .frame(width: proxy.size.width * 1.7, height: proxy.size.height * 1.24)
                }
        }
        .background(ShellColors.paper)
        .ignoresSafeArea()
        .accessibilityHidden(true)
    }
}
