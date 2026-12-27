import DsulCore
import PhotosUI
import QuickLook
import SwiftUI
import UniformTypeIdentifiers
import UIKit

// Files kept on an item (Kirby 2026-12-27), as the web has them
// (components/planner/item-files.tsx, lib/item-files-store.ts): a Files
// section on the item page that draws nothing until an item has a file or one
// is on its way, "Add" beside its heading, and ⋯'s Add photo or file; and the
// field's + menu's Photo or file, which holds picks above the field until ↵
// files the item, then adds them to it. The calls are
// lib/app-item-files.ts's, through PlannerSync (DsulCore ItemFiles.swift).
// Nothing here reaches a model or an agent.

/// A photo or file picked on the phone and not yet sent.
struct PickedFile: Identifiable, Equatable {
    let id = UUID()
    var name: String
    var mime: String
    var data: Data
    /// A small picture for the strip, for a photo.
    var preview: UIImage?
    /// The real size of a file over the cap, never read; nil for every other.
    var tooBig: Int? = nil

    static func == (a: PickedFile, b: PickedFile) -> Bool { a.id == b.id }
}

/// Where a pick comes from: the three ways the web's file input offers on an
/// iPhone.
enum FileSource: String, Identifiable {
    case library, camera, files
    var id: String { rawValue }
}

/// The three choices, as menu buttons (⋯'s submenu and the section's Add).
struct FileSourceButtons: View {
    var choose: (FileSource) -> Void

    var body: some View {
        Button("Photo Library", systemImage: "photo.on.rectangle") { choose(.library) }
        if CameraPicker.isAvailable {
            Button("Take Photo", systemImage: "camera") { choose(.camera) }
        }
        Button("Choose File", systemImage: "folder") { choose(.files) }
    }
}

/// Turns what the pickers hand back into `PickedFile`s.
enum PickedFileReader {
    /// A type the web shows as a picture keeps its bytes; any other picture
    /// (an iPhone's HEIC) becomes a JPEG, so the web can draw it too. Made
    /// smaller only if it is over the 10 MB a file may be.
    static func photo(_ raw: Data, type: UTType?) -> PickedFile? {
        let mime = type?.preferredMIMEType?.lowercased() ?? ""
        if itemFileIsThumbable(mime), raw.count <= ItemFileLimits.bytes {
            let ext = type?.preferredFilenameExtension ?? "jpg"
            return PickedFile(name: "Photo.\(ext)", mime: mime, data: raw, preview: preview(raw))
        }
        guard let image = UIImage(data: raw) else { return nil }
        return photo(image)
    }

    static func photo(_ image: UIImage) -> PickedFile? {
        var scale: CGFloat = 1
        for _ in 0..<5 {
            let drawn = scale == 1 ? image : resized(image, by: scale)
            if let jpeg = drawn.jpegData(compressionQuality: 0.85), jpeg.count <= ItemFileLimits.bytes {
                return PickedFile(name: "Photo.jpg", mime: "image/jpeg", data: jpeg, preview: preview(jpeg))
            }
            scale *= 0.75
        }
        return nil
    }

    /// The photos picked, in order; any that can't be read are left out.
    @MainActor
    static func load(_ items: [PhotosPickerItem]) async -> [PickedFile] {
        var out: [PickedFile] = []
        for item in items {
            guard let raw = try? await item.loadTransferable(type: Data.self) else { continue }
            let type = item.supportedContentTypes.first
            // Encoded off the main actor; only Sendable parts come back.
            let made = await Task.detached(priority: .userInitiated) { () -> (String, String, Data)? in
                guard let p = PickedFileReader.photo(raw, type: type) else { return nil }
                return (p.name, p.mime, p.data)
            }.value
            if let made {
                out.append(PickedFile(name: made.0, mime: made.1, data: made.2, preview: preview(made.2)))
            }
        }
        return out
    }

    /// Files from the Files picker. One over the cap is still returned, with
    /// no bytes, so the store can say why it wasn't added.
    @MainActor
    static func load(_ urls: [URL]) -> [PickedFile] {
        return urls.compactMap { url in
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
            let type = UTType(filenameExtension: url.pathExtension)
            let mime = type?.preferredMIMEType?.lowercased() ?? "application/octet-stream"
            let name = url.lastPathComponent
            if size > ItemFileLimits.bytes {
                return PickedFile(name: name, mime: mime, data: Data(), preview: nil, tooBig: size)
            }
            guard let data = try? Data(contentsOf: url) else { return nil }
            return PickedFile(name: name, mime: mime, data: data,
                              preview: itemFileIsThumbable(mime) ? preview(data) : nil)
        }
    }

    static func preview(_ data: Data) -> UIImage? {
        return UIImage(data: data)?.preparingThumbnail(of: CGSize(width: 120, height: 120))
    }

    private static func resized(_ image: UIImage, by scale: CGFloat) -> UIImage {
        let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = image.scale
        return UIGraphicsImageRenderer(size: size, format: format).image { _ in
            image.draw(in: CGRect(origin: .zero, size: size))
        }
    }
}

/// The phone's item files: what each item holds, what is on its way, and the
/// four calls. Lives on the planner (`SamplePlanner.files`), so the + menu's
/// adds and the item page share one count.
@MainActor
@Observable
final class ItemFilesStore {
    @ObservationIgnored weak var planner: SamplePlanner?
    private(set) var lists: [UUID: [AppItemFile]] = [:]
    private(set) var thumbs: [String: URL] = [:]
    private(set) var uploading: [UUID: Int] = [:]
    /// False once the server said files aren't there (before 073).
    private(set) var available: Bool? = nil

    /// A signed-in planner with files on its server; the sample has none.
    var offers: Bool { planner?.sync != nil && available != false }

    /// How many more `itemId` can take, counting what is on its way.
    func room(_ itemId: UUID) -> Int {
        return ItemFileLimits.perItem - (lists[itemId]?.count ?? 0) - (uploading[itemId] ?? 0)
    }

    func load(_ itemId: UUID) async {
        guard let sync = planner?.sync else { return }
        guard let list = try? await sync.listItemFiles(itemId) else { return }
        available = list.available
        lists[itemId] = list.files
        for (id, link) in list.thumbs {
            if let url = URL(string: link) { thumbs[id] = url }
        }
    }

    /// Adds `picked` to the item, one at a time, saying in the banner why any
    /// wasn't. A new item's capture may still be queued: its files wait for
    /// it (a file's row needs the item there), up to a minute.
    func add(_ itemId: UUID, _ picked: [PickedFile]) {
        guard let sync = planner?.sync, !picked.isEmpty else { return }
        var sending: [PickedFile] = []
        for file in picked {
            if let big = file.tooBig {
                say(ItemFileRefusal.check(size: big)?.sentence(file.name))
                continue
            }
            if let refusal = ItemFileRefusal.check(size: file.data.count) {
                say(refusal.sentence(file.name))
                continue
            }
            sending.append(file)
        }
        let room = max(0, room(itemId))
        if sending.count > room {
            say(ItemFileRefusal.itemFull.sentence(""))
            sending = Array(sending.prefix(room))
        }
        guard !sending.isEmpty else { return }
        uploading[itemId, default: 0] += sending.count
        Task { [weak self] in
            var waited = 0
            while sync.isQueued(itemId), waited < 120 {
                try? await Task.sleep(for: .milliseconds(500))
                waited += 1
            }
            for file in sending {
                do {
                    let added = try await sync.addItemFile(itemId, name: file.name, mime: file.mime, data: file.data)
                    self?.lists[itemId, default: []].append(added)
                } catch APIError.rejected(_, let code) {
                    self?.say(ItemFileRefusal(code: code).sentence(file.name))
                } catch APIError.signedOut {
                    // The planner is going.
                } catch {
                    self?.say(ItemFileRefusal.failed.sentence(file.name))
                }
                self?.uploading[itemId, default: 1] -= 1
            }
            await self?.load(itemId)
        }
    }

    /// Deletes one file. True once it is gone.
    func remove(_ itemId: UUID, _ file: AppItemFile) async -> Bool {
        guard let sync = planner?.sync else { return false }
        do {
            try await sync.deleteItemFile(itemId, fileId: file.id)
            lists[itemId]?.removeAll { $0.id == file.id }
            return true
        } catch {
            say("Couldn\u{2019}t delete \(file.name). Try again.")
            return false
        }
    }

    /// The file on this phone, under its own name, for Quick Look.
    func download(_ itemId: UUID, _ file: AppItemFile) async -> URL? {
        guard let sync = planner?.sync else { return nil }
        do {
            let link = try await sync.itemFileLink(itemId, fileId: file.id)
            let (data, response) = try await HTTP.session.data(from: link)
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw APIError.unavailable }
            let folder = FileManager.default.temporaryDirectory
                .appendingPathComponent("item-files", isDirectory: true)
                .appendingPathComponent(file.id, isDirectory: true)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let safe = file.name.replacingOccurrences(of: "/", with: "-")
            let url = folder.appendingPathComponent(safe.isEmpty ? "File" : safe)
            try data.write(to: url, options: [.atomic, .completeFileProtection])
            return url
        } catch {
            say("Couldn\u{2019}t open \(file.name). Try again.")
            return nil
        }
    }

    private func say(_ text: String?) {
        guard let text, !text.isEmpty else { return }
        planner?.show(text, isError: true)
    }
}

/// The three pickers, opened by setting `source`; what they pick goes to
/// `onPicked`.
struct FilePickers: ViewModifier {
    @Binding var source: FileSource?
    var maxCount: Int
    var onPicked: ([PickedFile]) -> Void
    @State private var photos: [PhotosPickerItem] = []

    func body(content: Content) -> some View {
        content
            .photosPicker(isPresented: Binding(get: { source == .library },
                                               set: { if !$0, source == .library { source = nil } }),
                          selection: $photos, maxSelectionCount: max(1, maxCount), matching: .images)
            .onChange(of: photos) { _, picks in
                guard !picks.isEmpty else { return }
                photos = []
                Task {
                    let read = await PickedFileReader.load(picks)
                    if !read.isEmpty { onPicked(read) }
                }
            }
            .fullScreenCover(isPresented: Binding(get: { source == .camera },
                                                  set: { if !$0, source == .camera { source = nil } })) {
                CameraPicker { image in
                    if let picked = PickedFileReader.photo(image) { onPicked([picked]) }
                }
                .ignoresSafeArea()
            }
            .fileImporter(isPresented: Binding(get: { source == .files },
                                               set: { if !$0, source == .files { source = nil } }),
                          allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
                guard case .success(let urls) = result else { return }
                let read = PickedFileReader.load(Array(urls.prefix(max(1, maxCount))))
                if !read.isEmpty { onPicked(read) }
            }
    }
}

extension View {
    func filePickers(_ source: Binding<FileSource?>, maxCount: Int,
                     onPicked: @escaping ([PickedFile]) -> Void) -> some View {
        modifier(FilePickers(source: source, maxCount: maxCount, onPicked: onPicked))
    }
}

/// The item page's Files section: nothing until the item has a file or one
/// is on its way; then "Files" with Add beside it, a row a file (a picture's
/// thumbnail or the type's badge, the name and size; a tap opens it in Quick
/// Look; ✕ asks, then deletes), and "Adding a file…" while any upload runs.
struct ItemFilesSection: View {
    let itemId: UUID
    var onAdd: (FileSource) -> Void
    @Environment(SamplePlanner.self) private var planner
    @State private var opening: String? = nil
    @State private var preview: URL? = nil
    @State private var confirming: AppItemFile? = nil

    var body: some View {
        let store = planner.files
        let files = store.lists[itemId] ?? []
        let uploading = store.uploading[itemId] ?? 0
        Group {
            if files.isEmpty && uploading == 0 {
                Color.clear.frame(height: 0)
            } else {
                VStack(alignment: .leading, spacing: 2) {
                    HStack {
                        Text("Files")
                            .textCase(.uppercase)
                            .accessibilityAddTraits(.isHeader)
                        Spacer(minLength: 8)
                        if store.room(itemId) > 0 {
                            Menu {
                                FileSourceButtons(choose: onAdd)
                            } label: {
                                Text("Add").frame(minHeight: 32)
                            }
                            .accessibilityLabel("Add a photo or file")
                        }
                    }
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)

                    ForEach(files) { file in
                        row(file, store: store)
                    }
                    if uploading > 0 {
                        HStack(spacing: 10) {
                            ProgressView().controlSize(.small).frame(width: 36)
                            Text(uploading == 1 ? "Adding a file\u{2026}" : "Adding \(uploading) files\u{2026}")
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                        }
                        .frame(minHeight: 44)
                    }
                }
                .padding(.top, 4)
            }
        }
        .task(id: itemId) { await store.load(itemId) }
        .quickLookPreview($preview)
        .confirmationDialog("Delete this file?", isPresented: Binding(get: { confirming != nil },
                                                                     set: { if !$0 { confirming = nil } }),
                            titleVisibility: .visible, presenting: confirming) { file in
            Button("Delete", role: .destructive) {
                Task { _ = await store.remove(itemId, file) }
            }
            Button("Keep", role: .cancel) {}
        } message: { _ in
            Text("It can\u{2019}t be brought back.")
        }
    }

    private func row(_ file: AppItemFile, store: ItemFilesStore) -> some View {
        HStack(spacing: 10) {
            Button {
                guard opening == nil else { return }
                opening = file.id
                Task {
                    let url = await store.download(itemId, file)
                    opening = nil
                    preview = url
                }
            } label: {
                HStack(spacing: 10) {
                    ItemFileTile(file: file, thumb: store.thumbs[file.id], busy: opening == file.id)
                    Text(file.name)
                        .font(.subheadline)
                        .foregroundStyle(.primary)
                        .lineLimit(1)
                        .truncationMode(.middle)
                    Spacer(minLength: 4)
                    Text(itemFileSizeLabel(file.size))
                        .font(.caption)
                        .monospacedDigit()
                        .foregroundStyle(.secondary)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(RowPressStyle(verticalBleed: 0))
            .accessibilityLabel("\(file.name), \(itemFileSizeLabel(file.size))")
            .accessibilityHint("Opens the file")

            Button {
                confirming = file
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(.secondary)
                    .frame(width: 36, height: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Delete \(file.name)")
        }
        .frame(minHeight: 44)
    }
}

/// A file's 36pt tile: the picture itself, or the type's badge.
struct ItemFileTile: View {
    let file: AppItemFile
    let thumb: URL?
    var busy: Bool = false

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 8, style: .continuous)
        ZStack {
            shape.fill(ShellColors.well)
            if let thumb, itemFileIsThumbable(file.mime) {
                AsyncImage(url: thumb) { image in
                    image.resizable().scaledToFill()
                } placeholder: {
                    Color.clear
                }
            } else {
                Text(itemFileBadge(name: file.name, mime: file.mime))
                    .font(.system(size: 9, weight: .bold))
                    .foregroundStyle(.secondary)
            }
            if busy {
                shape.fill(.ultraThinMaterial)
                ProgressView().controlSize(.small)
            }
        }
        .frame(width: 36, height: 36)
        .clipShape(shape)
        .overlay(shape.strokeBorder(ShellColors.hairline, lineWidth: 0.5))
        .accessibilityHidden(true)
    }
}
