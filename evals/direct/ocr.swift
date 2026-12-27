// Reads the text in images with macOS's own text recognition.
// Usage: ocr <image>... — prints one JSON line per image: [{"text", "h"}], h in pixels.
import Foundation
import ImageIO
import Vision

for path in CommandLine.arguments.dropFirst() {
  guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil), let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else {
    FileHandle.standardError.write("can't read \(path)\n".data(using: .utf8)!)
    exit(1)
  }
  let req = VNRecognizeTextRequest()
  req.recognitionLevel = .accurate
  req.usesLanguageCorrection = false
  req.recognitionLanguages = ["en-US"]
  try VNImageRequestHandler(cgImage: img).perform([req])
  let lines = (req.results ?? []).compactMap { o -> [String: Any]? in
    guard let t = o.topCandidates(1).first else { return nil }
    return ["text": t.string, "h": Int(o.boundingBox.height * CGFloat(img.height)), "y": Double(1 - o.boundingBox.maxY)]
  }
  let data = try JSONSerialization.data(withJSONObject: lines)
  print(String(data: data, encoding: .utf8)!)
}
