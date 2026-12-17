import AppKit
import WebKit

extension Workspace: WKUIDelegate {
  func webView(
    _ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
    initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void
  ) {
    guard frame.isMainFrame, webView === web, !smoke else {
      completionHandler(nil)
      return
    }
    let picker = NSOpenPanel()
    picker.canChooseFiles = true
    picker.canChooseDirectories = false
    picker.allowsMultipleSelection = parameters.allowsMultipleSelection
    picker.beginSheetModal(for: window) { answer in
      completionHandler(answer == .OK ? picker.urls : nil)
    }
  }
  func receiveFile(_ cmd: [String: Any], _ id: Int) {
    do {
      if cmd["op"] as? String == "file_page" {
        let data = try JSONSerialization.data(
          withJSONObject: ["data": try exports.page(cmd)], options: [.withoutEscapingSlashes])
        reply(id, String(decoding: data, as: UTF8.self))
        return
      }
      let file = try exports.receive(cmd)
      reply(id, "{\"data\":true}")
      guard let file else { return }
      DispatchQueue.main.async { [weak self] in
        guard let self, !smoke else {
          file.remove()
          return
        }
        if cmd["op"] as? String == "file_open" {
          guard
            [
              "html", "htm", "txt", "md", "mp4", "m4v", "mov", "webm", "webp", "jpg", "jpeg", "png",
              "gif", "mp3", "wav", "m4a", "ogg", "pdf",
            ].contains(file.url.pathExtension.lowercased()),
            let scheme = URL(string: "https://cove.invalid/"),
            let browser = NSWorkspace.shared.urlForApplication(toOpen: scheme)
          else {
            self.fileAlert()
            file.remove()
            return
          }
          NSWorkspace.shared.open(
            [file.url], withApplicationAt: browser, configuration: NSWorkspace.OpenConfiguration()
          ) { [weak self] _, err in
            if err != nil { DispatchQueue.main.async { self?.fileAlert() } }
          }
        } else {
          let panel = NSSavePanel()
          panel.nameFieldStringValue = file.url.lastPathComponent
          panel.beginSheetModal(for: self.window) { [weak self] answer in
            defer { file.remove() }
            guard answer == .OK, let url = panel.url else { return }
            do {
              let bytes = try Data(contentsOf: file.url, options: .mappedIfSafe)
              try bytes.write(to: url, options: .atomic)
            } catch { self?.fileAlert() }
          }
        }
      }
    } catch {
      reply(
        id,
        "{\"error\":\(jsonString(riffText("Файл не получен целиком", "Incomplete file transfer")))}"
      )
    }
  }
  func reply(_ id: Int, _ response: String) {
    DispatchQueue.main.async { [weak self] in
      self?.web.evaluateJavaScript("window.coveReply(\(id),\(jsonString(response)))")
    }
  }
  private func fileAlert() {
    web.evaluateJavaScript(
      "window.toast(\(jsonString(riffText("Не удалось открыть или сохранить файл", "Couldn’t open or save the file"))))"
    )
  }
}
