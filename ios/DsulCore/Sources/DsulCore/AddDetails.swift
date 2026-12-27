// The phone field's + menu (P2, Kirby 2026-12-26), as lib/add-details.ts has
// it: what the menu set for the next add, and which of it an add keeps.
// Files ride beside these on the iPhone (the shell holds them; ItemFiles.swift).

/// lib/add-details.ts `ADD_REPEATS`: the repeats the menu offers, in its
/// order (custom days need the item page).
public let addRepeats = ["daily", "weekdays", "weekends", "monthly"]

/// lib/add-details.ts `AddDetails`, without `files`: a time, a project and a
/// repeat set from the + menu, held by the shell until ↵ files the item.
public struct AddDetails: Sendable, Hashable {
    /// "HH:mm".
    public var startTime: String?
    /// The project's id and name: the edit sends the id, and the name is
    /// what the strip shows.
    public var projectId: String?
    public var projectName: String?
    /// One of `addRepeats`.
    public var repeatFrequency: String?

    public init(startTime: String? = nil, projectId: String? = nil, projectName: String? = nil,
                repeatFrequency: String? = nil) {
        self.startTime = startTime
        self.projectId = projectId
        self.projectName = projectName
        self.repeatFrequency = repeatFrequency
    }

    public static let none = AddDetails()

    /// lib/add-details.ts `hasDetails`.
    public var isEmpty: Bool {
        startTime == nil && projectId == nil && repeatFrequency == nil
    }

    /// lib/add-details.ts `detailsFor`: a time and a repeat need a day, so an
    /// add to the braindump keeps only the project.
    public func kept(dated: Bool) -> AddDetails {
        dated ? self : AddDetails(projectId: projectId, projectName: projectName)
    }
}
