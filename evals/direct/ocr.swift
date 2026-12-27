// Reads the text in images with macOS's own text recognition. On a whole 1080p frame it skips
// some small text that a person reads easily, so each frame is also read in six overlapping parts.
// Usage: ocr <image>... — prints one JSON line per image: [{"text", "h"}], h in pixels.
import Foundation
import ImageIO
import Vision

for path in CommandLine.arguments.dropFirst() {
  guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil), let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else {
    FileHandle.standardError.write("can't read \(path)\n".data(using: .utf8)!)
    exit(1)
  }
  let w = CGFloat(img.width), h = CGFloat(img.height)
  var parts = [CGRect(x: 0, y: 0, width: w, height: h)]
  for x in [0, 0.3, 0.6] { for y in [0, 0.45] { parts.append(CGRect(x: w * x, y: h * y, width: w * 0.4, height: h * 0.55)) } }
  var lines: [[String: Any]] = []
  for r in parts {
    let req = VNRecognizeTextRequest()
    req.recognitionLevel = .accurate
    req.usesLanguageCorrection = false
    req.recognitionLanguages = ["en-US"]
    try VNImageRequestHandler(cgImage: img.cropping(to: r)!).perform([req])
    for o in req.results ?? [] {
      guard let t = o.topCandidates(1).first else { continue }
      lines.append(["text": t.string, "h": Int(o.boundingBox.height * r.height), "y": Double((r.minY + (1 - o.boundingBox.maxY) * r.height) / h)])
    }
  }
  let data = try JSONSerialization.data(withJSONObject: lines)
  print(String(data: data, encoding: .utf8)!)
}
