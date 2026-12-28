import DsulCore
import Foundation

/// Display's device copy (DsulCore `DisplayPrefs`): one JSON blob in the
/// app's defaults, as the web keeps its own in the browser's `dsul-view`.
extension DisplayPrefs {
    static let storageKey = "dsul.display"

    static func load(from defaults: UserDefaults = .standard) -> DisplayPrefs {
        guard let data = defaults.data(forKey: storageKey),
              let prefs = try? JSONDecoder().decode(DisplayPrefs.self, from: data) else { return DisplayPrefs() }
        return prefs
    }

    func save(to defaults: UserDefaults = .standard) {
        if let data = try? JSONEncoder().encode(self) {
            defaults.set(data, forKey: Self.storageKey)
        }
    }
}
