import AppKit

let mark = NSImage(contentsOfFile: "ui/mark.svg")!
for points in [16, 32, 128, 256, 512] {
  for scale in [1, 2] {
    let px = points * scale
    let image = NSBitmapImageRep(
      bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4,
      hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: image)!
    let edge = CGFloat(px) * 0.045
    mark.draw(
      in: NSRect(x: edge, y: edge, width: CGFloat(px) - edge * 2, height: CGFloat(px) - edge * 2))
    NSGraphicsContext.restoreGraphicsState()
    let suffix = scale == 1 ? "" : "@2x"
    try image.representation(using: .png, properties: [:])!.write(
      to: URL(fileURLWithPath: "out/Riff.iconset/icon_\(points)x\(points)\(suffix).png"))
  }
}
