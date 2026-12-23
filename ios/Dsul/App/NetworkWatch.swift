import Foundation
import Network
import Observation

/// Counts the times the phone got a network back, so AppGate can send what
/// waited there and then. Never asked whether there is one: a network with no
/// server behind it (a hotel's sign-in page) says yes too, so only a request
/// answers that.
@MainActor @Observable
final class NetworkWatch {
    static let shared = NetworkWatch()

    private(set) var returns = 0

    @ObservationIgnored private var isUp = true
    @ObservationIgnored private let monitor = NWPathMonitor()

    init() {
        monitor.pathUpdateHandler = { [weak self] path in
            let up = path.status == .satisfied
            Task { @MainActor [weak self] in self?.heard(up) }
        }
        monitor.start(queue: DispatchQueue(label: "dsul.network"))
    }

    private func heard(_ up: Bool) {
        if up && !isUp { returns += 1 }
        isUp = up
    }
}
