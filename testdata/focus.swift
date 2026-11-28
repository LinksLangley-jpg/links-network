// Where the subject of a photo is, for cropping (Apple Vision, on the Mac).
// focus <image> -> prints JSON {"faces":[[x,y,w,h],...],"salient":[x,y,w,h],"w":W,"h":H}  (0..1, origin TOP-left)
import Foundation
import Vision
import AppKit
let path = CommandLine.arguments[1]
guard let img = NSImage(contentsOfFile: path), let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) else { print("{\"error\":\"cannot read\"}"); exit(1) }
let h = VNImageRequestHandler(cgImage: cg, options: [:])
let faces = VNDetectFaceRectanglesRequest(), sal = VNGenerateAttentionBasedSaliencyImageRequest()
try? h.perform([faces, sal])
func box(_ r: CGRect) -> [Double] { [Double(r.minX), Double(1 - r.maxY), Double(r.width), Double(r.height)] }
let f = (faces.results ?? []).filter { $0.confidence > 0.6 }.map { box($0.boundingBox) }
var s: [Double] = [0.25, 0.25, 0.5, 0.5]
if let o = sal.results?.first as? VNSaliencyImageObservation, let objs = o.salientObjects, !objs.isEmpty {
  let u = objs.map { $0.boundingBox }.reduce(objs[0].boundingBox) { $0.union($1) }; s = box(u) }
let out: [String: Any] = ["faces": f, "salient": s, "w": cg.width, "h": cg.height]
print(String(data: try! JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)
