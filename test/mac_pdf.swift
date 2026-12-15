import CoreGraphics
import Foundation
import ImageIO

@main struct PdfCheck {
  static func main() throws {
    let transfers = Transfers()
    let bytes = NSMutableData()
    let dest = CGDataConsumer(data: bytes)!
    var rect = CGRect(x: 0, y: 0, width: 400, height: 540)
    let canvas = CGContext(consumer: dest, mediaBox: &rect, nil)!
    for g: CGFloat in [0.2, 0.8] {
      canvas.beginPDFPage(nil)
      canvas.setFillColor(gray: g, alpha: 1)
      canvas.fill(rect.insetBy(dx: 25, dy: 18))
      canvas.endPDFPage()
    }
    canvas.closePDF()
    let key = String(repeating: "A", count: 24)
    let first: [String: Any] = ["key": key, "op": "file_page", "page": 1]
    let begin: [String: Any] = [
      "key": key, "name": "Результат 1.pdf", "mime": "application/pdf", "size": bytes.length,
      "op": "file_begin",
    ]
    _ = try transfers.receive(begin)
    precondition((try? transfers.page(first)) == nil)
    _ = try transfers.receive([
      "op": "file_append", "key": key, "offset": 0, "body": (bytes as Data).base64EncodedString(),
    ])
    let page1 = try transfers.page(first)
    let page2 = try transfers.page(["key": key, "page": 2])
    precondition(page1["pages"] as? Int == 2 && page2["page"] as? Int == 2)
    precondition(page1["jpg"] as? String != page2["jpg"] as? String)
    for result in [page1, page2] {
      let jpeg = Data(base64Encoded: result["jpg"] as! String)!
      let image = CGImageSourceCreateImageAtIndex(
        CGImageSourceCreateWithData(jpeg as CFData, nil)!, 0, nil)!
      precondition(image.height == 2000 && image.width > 1400)
    }
    precondition((try? transfers.page(["key": key, "page": 3])) == nil)
    _ = try transfers.receive(["op": "file_abort", "key": key])
    precondition((try? transfers.page(first)) == nil)
    print(
      "PASS native PDF renderer, 2 distinct pages, rejects incomplete/transferred/disposed files and invalid pages"
    )
  }
}
