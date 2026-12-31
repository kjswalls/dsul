import DsulCore
import PhotosUI
import SwiftUI
import UIKit

/// (Mobile overhaul R3) Pictures in Ask: a photo shrunk on the phone so its
/// long edge is at most `ChatImageLimits.longEdge` and re-encoded as JPEG,
/// smaller again until it fits the route's cap, as the web's attach does
/// (components/ai/chat-image-attach.ts). Sent with one question, never kept.
enum AskPictureEncoder {
    /// A JPEG that fits, from any picture's bytes; nil when it isn't one.
    static func jpeg(from data: Data) -> Data? {
        guard let image = UIImage(data: data) else { return nil }
        return jpeg(from: image)
    }

    static func jpeg(from image: UIImage) -> Data? {
        let width = Int(image.size.width * image.scale)
        let height = Int(image.size.height * image.scale)
        guard width > 0, height > 0 else { return nil }
        var edge = ChatImageLimits.longEdge
        for _ in 0..<6 {
            let size = ChatImageLimits.scaled(width: width, height: height, longEdge: edge)
            let format = UIGraphicsImageRendererFormat.default()
            format.scale = 1
            format.opaque = true
            let renderer = UIGraphicsImageRenderer(size: CGSize(width: size.width, height: size.height), format: format)
            let drawn = renderer.image { _ in
                image.draw(in: CGRect(x: 0, y: 0, width: size.width, height: size.height))
            }
            for quality in [0.8, 0.65, 0.5] {
                if let data = drawn.jpegData(compressionQuality: quality), ChatImageLimits.fits(bytes: data.count) {
                    return data
                }
            }
            edge = edge * 3 / 4
        }
        return nil
    }

    /// The bytes of each picked photo, shrunk and encoded off the main actor,
    /// in the order picked; any that can't be read are left out.
    static func load(_ items: [PhotosPickerItem]) async -> [Data] {
        var out: [Data] = []
        for item in items {
            guard let raw = try? await item.loadTransferable(type: Data.self) else { continue }
            let encoded = await Task.detached(priority: .userInitiated) { AskPictureEncoder.jpeg(from: raw) }.value
            if let encoded { out.append(encoded) }
        }
        return out
    }
}

/// The pictures waiting in Ask's field, above it: a thumbnail each with a ✕
/// that takes it out.
struct AskAttachmentStrip: View {
    var pictures: [AskPicture]
    var onRemove: (UUID) -> Void

    var body: some View {
        HStack(spacing: 8) {
            ForEach(Array(pictures.enumerated()), id: \.element.id) { index, picture in
                ZStack(alignment: .topTrailing) {
                    AskThumbnail(jpeg: picture.jpeg, side: 56)
                        .accessibilityHidden(true)
                    Button {
                        onRemove(picture.id)
                    } label: {
                        Image(systemName: "xmark")
                            .font(.system(size: 10, weight: .bold))
                            .foregroundStyle(Color.primary)
                            .frame(width: 22, height: 22)
                            .background(Circle().fill(ShellColors.face))
                            .overlay(Circle().strokeBorder(ShellColors.hairline, lineWidth: 0.5))
                            .frame(width: 32, height: 32)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(PressScaleStyle(scale: 0.9))
                    .offset(x: 10, y: -10)
                    .accessibilityLabel("Remove picture \(index + 1)")
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.top, 8)
        .padding(.leading, 4)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(chatImageCountLabel(pictures.count) + " added")
    }
}

/// One picture, cropped square with soft corners.
struct AskThumbnail: View {
    var jpeg: Data
    var side: CGFloat

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 10, style: .continuous)
        Group {
            if let image = UIImage(data: jpeg) {
                Image(uiImage: image).resizable().scaledToFill()
            } else {
                ShellColors.well
            }
        }
        .frame(width: side, height: side)
        .clipShape(shape)
        .overlay(shape.strokeBorder(ShellColors.hairline, lineWidth: 0.5))
    }
}

/// A question's pictures on the thread: the ones this phone still holds, and
/// a plain tile for each it doesn't (a thread opened from History keeps only
/// the count, as the web's does).
struct AskSentPictures: View {
    var pictures: [Data]
    var count: Int

    var body: some View {
        HStack(spacing: 6) {
            Spacer(minLength: 0)
            ForEach(Array(pictures.enumerated()), id: \.offset) { _, jpeg in
                AskThumbnail(jpeg: jpeg, side: 84)
            }
            if count > pictures.count {
                Label(chatImageCountLabel(count - pictures.count), systemImage: "photo")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .padding(.horizontal, 10)
                    .frame(height: 32)
                    .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(ShellColors.well))
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(chatImageCountLabel(count))
    }
}

/// The camera, for "Take a photo": UIKit's picker, whose one photo comes back
/// as a UIImage.
struct CameraPicker: UIViewControllerRepresentable {
    var onPicked: (UIImage) -> Void
    @Environment(\.dismiss) private var dismiss

    static var isAvailable: Bool { UIImagePickerController.isSourceTypeAvailable(.camera) }

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ controller: UIImagePickerController, context: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    @MainActor
    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let parent: CameraPicker

        init(_ parent: CameraPicker) { self.parent = parent }

        func imagePickerController(_ picker: UIImagePickerController,
                                   didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            if let image = info[.originalImage] as? UIImage { parent.onPicked(image) }
            parent.dismiss()
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
            parent.dismiss()
        }
    }
}

/// Ask's photo picker and camera, for whichever field asks (bar D's, an
/// item page's): what is picked or taken is shrunk and encoded here, and waits
/// above the field for the next question.
private struct AskPicturePickers: ViewModifier {
    var thread: AskThread
    @Binding var photosOpen: Bool
    @Binding var cameraOpen: Bool
    @State private var picks: [PhotosPickerItem] = []

    func body(content: Content) -> some View {
        content
            .photosPicker(isPresented: $photosOpen, selection: $picks,
                          maxSelectionCount: max(1, ChatImageLimits.count - thread.attachments.count),
                          matching: .images)
            .onChange(of: picks) { _, picked in
                guard !picked.isEmpty else { return }
                picks = []
                let thread = thread
                Task {
                    for jpeg in await AskPictureEncoder.load(picked) { thread.attach(jpeg) }
                }
            }
            .fullScreenCover(isPresented: $cameraOpen) {
                CameraPicker { image in
                    if let jpeg = AskPictureEncoder.jpeg(from: image) { thread.attach(jpeg) }
                }
                .ignoresSafeArea()
            }
    }
}

extension View {
    func askPictures(_ thread: AskThread, photosOpen: Binding<Bool>, cameraOpen: Binding<Bool>) -> some View {
        modifier(AskPicturePickers(thread: thread, photosOpen: photosOpen, cameraOpen: cameraOpen))
    }
}
