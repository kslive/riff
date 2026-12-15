// Recreate the short, silent recording used in the offline design example.
// Usage: swift scripts/preview-video.swift ui/demo-transition.mp4
import AVFoundation
import CoreGraphics
import Foundation

let url = URL(fileURLWithPath: CommandLine.arguments[1])
let writer = try AVAssetWriter(outputURL: url, fileType:.mp4)
let w = 960, h = 540, fps = 24, count = 120
let input = AVAssetWriterInput(mediaType:.video, outputSettings:[
    AVVideoCodecKey:AVVideoCodecType.h264, AVVideoWidthKey:w, AVVideoHeightKey:h,
    AVVideoCompressionPropertiesKey:[AVVideoAverageBitRateKey:420000, AVVideoMaxKeyFrameIntervalKey:24]])
input.expectsMediaDataInRealTime = false
let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput:input,
    sourcePixelBufferAttributes:[kCVPixelBufferPixelFormatTypeKey as String:kCVPixelFormatType_32BGRA,
        kCVPixelBufferWidthKey as String:w,kCVPixelBufferHeightKey as String:h])
writer.add(input)
guard writer.startWriting() else { fatalError("Video encoder unavailable") }
writer.startSession(atSourceTime:.zero)
let space = CGColorSpaceCreateDeviceRGB()
func rgb(_ r:CGFloat,_ g:CGFloat,_ b:CGFloat,_ a:CGFloat=1)->CGColor { CGColor(red:r,green:g,blue:b,alpha:a) }
func fill(_ c:CGContext, _ r:CGRect, _ radius:Double,_ color:CGColor){
    c.addPath(CGPath(roundedRect:r,cornerWidth:radius,cornerHeight:radius,transform:nil))
    c.setFillColor(color)
    c.fillPath()
}
let bg = CGGradient(colorsSpace:space, colors:[rgb(0.06,0.06,0.105),rgb(0.21,0.16,0.3),rgb(0.13,0.12,0.21)] as CFArray, locations:nil)!
let face = CGGradient(colorsSpace:space, colors:[rgb(0.02,0.025,0.045),rgb(0.13,0.085,0.26),rgb(0.49,0.125,0.29)] as CFArray, locations:nil)!
func frame(_ i:Int){
    var image:CVPixelBuffer?
    guard let pool=adaptor.pixelBufferPool,CVPixelBufferPoolCreatePixelBuffer(nil,pool,&image)==kCVReturnSuccess, let b=image else {fatalError("Frame allocation failed")}
    CVPixelBufferLockBaseAddress(b,[])
    let c=CGContext(data:CVPixelBufferGetBaseAddress(b),width:w,height:h,bitsPerComponent:8,bytesPerRow:CVPixelBufferGetBytesPerRow(b),space:space,bitmapInfo:CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue)!
    c.drawLinearGradient(bg,start:CGPoint(x:0,y:0),end:CGPoint(x:w,y:h),options:[])
    let t = Double(i)*Double.pi*2/Double(count)
    let f = pow((1+cos(t))/2,1.4)
    let width=232+354*f, height=440.0
    c.translateBy(x:(960-width)/2,y:(540-height)/2)
    c.setShadow(offset:CGSize(width:0,height:-22),blur:36,color:rgb(0,0,0,0.55))
    fill(c,CGRect(x:-9,y:-9,width:width+18,height:height+18),34,rgb(0.63,0.61,0.73))
    c.setShadow(offset:.zero,blur:0,color:nil)
    fill(c,CGRect(x:-7.5,y:-7.5,width:width+15,height:height+15),33,rgb(0.025,0.025,0.035))
    c.addPath(CGPath(roundedRect:CGRect(x:0,y:0,width:width,height:height),cornerWidth:27,cornerHeight:27,transform:nil))
    c.clip()
    c.drawLinearGradient(face,start:CGPoint(x:width*0.4,y:65),end:CGPoint(x:width,y:height),options:[.drawsBeforeStartLocation,.drawsAfterEndLocation])
    c.setBlendMode(.plusLighter)
    for j in 0..<72 {
        let v = Double(j)/71
        let a = 0.08+0.12*abs(cos(v*7))
        let color = rgb(0.48+v*0.51,0.21+v*0.26,1-v*0.64,a)
        c.setStrokeColor(color)
        c.setLineWidth(0.92)
        for k in 0...148 {
            let u = Double(k)/148
            let e = cos(u*5.0+v*3.1+t*2)
            let dy = sin(u*9-v*2.7+t)*71+cos(t*3+u*5)*(v-0.5)*134
            let pt=CGPoint(x:u*width, y:255+e*16+dy)
            if k==0 {c.move(to:pt)} else {c.addLine(to:pt)}
        }
        c.strokePath()
    }
    c.setBlendMode(.normal)
    for j in 0..<42 {
        let u=Double(j)/41
        let vol=abs(sin(t*4+u*12))+0.55*abs(sin(u*42+t*8))
        let a=3+vol*13
        fill(c,CGRect(x:26+u*(width-54),y:118-a/2,width:2.5,height:a),1.25,rgb(1,1,1,u<Double(i)/120 ? 1:0.36))
    }
    fill(c,CGRect(x:width/2-23,y:32,width:46,height:46),23,rgb(1,1,1))
    for x in [-6.0,2.0]{fill(c,CGRect(x:width/2+x,y:47,width:4,height:16),1.5,rgb(0.05,0.03,0.12))}
    fill(c,CGRect(x:width/2-34,y:8,width:68,height:3),1.5,rgb(1,1,1,0.8))
    for j in 0..<7{
        let a=5+abs(cos(Double(j)*1.3+t*4))*17
        fill(c,CGRect(x:24+Double(j)*4.2,y:402-a/2,width:2.2,height:a),1.1,rgb(1,1,1))
    }
    let dot = CGRect(x:width-36,y:398,width:8,height:8)
    fill(c,dot,4,rgb(1,0.5,0.57,0.87))
    CVPixelBufferUnlockBaseAddress(b,[])
    guard adaptor.append(b,withPresentationTime:CMTime(value:Int64(i),timescale:Int32(fps))) else {fatalError("Video append failed")}
}
for i in 0..<count{
    while !input.isReadyForMoreMediaData && writer.status == .writing { Thread.sleep(forTimeInterval:0.002) }
    autoreleasepool{ frame(i) }
}
input.markAsFinished()
let ended=DispatchSemaphore(value:0)
writer.finishWriting{ ended.signal() }
ended.wait()
guard writer.status == .completed else { fatalError("Video write failed") }
