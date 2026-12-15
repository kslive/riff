import AVFoundation
import Speech

// The mic is started only from a foreground tap. Slots discard late recognition
// callbacks, including a permission dialog answered after a cancellation.
final class Dictation {
    private var engine:AVAudioEngine?
    private var request:SFSpeechAudioBufferRecognitionRequest?
    private var task:SFSpeechRecognitionTask?
    private var recognizer:SFSpeechRecognizer?
    private var onResult:((String,String)->Void)?
    private var current=UUID()
    private var latest=""
    private var pause:DispatchWorkItem?
    private var ending=false
    func start(_ language:String,reply:@escaping (String,String)->Void) {
        cancel()
        onResult=reply
        let slot=current
        let locale=["ru-RU","en-US"].contains(language) ? Locale(identifier:language):Locale.current
        guard let recognizer=SFSpeechRecognizer(locale:locale) else{
            complete("Не удалось выбрать язык диктовки");return
        }
        self.recognizer=recognizer
        SFSpeechRecognizer.requestAuthorization{[weak self] status in
            DispatchQueue.main.async{
                guard let self, self.current==slot else{return}
                guard status == .authorized else{
                    self.complete("Разреши распознавание речи для Cove в настройках macOS");return
                }
                AVCaptureDevice.requestAccess(for:.audio){[weak self] granted in
                    DispatchQueue.main.async{
                        guard let self, self.current==slot else{return}
                        if granted {self.listen(recognizer,slot)}
                        else {self.complete("Разреши Cove доступ к микрофону в настройках macOS")}
                    }
                }
            }
        }
        DispatchQueue.main.asyncAfter(deadline:.now()+70){[weak self] in
            guard let self,self.current==slot else{return}
            self.complete()
        }
    }
    private func listen(_ recognizer:SFSpeechRecognizer,_ slot:UUID){
        guard recognizer.isAvailable else {complete("Распознавание речи сейчас недоступно");return}
        let engine=AVAudioEngine()
        let input=engine.inputNode
        let format=input.outputFormat(forBus:0)
        guard format.channelCount>0,format.sampleRate>0 else{complete("Не выбран микрофон");return}
        let request=SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults=true
        request.taskHint = .dictation
        if recognizer.supportsOnDeviceRecognition{request.requiresOnDeviceRecognition=true}
        self.request=request;self.engine=engine
        input.installTap(onBus:0,bufferSize:1024,format:format){ buffer,_ in request.append(buffer) }
        task=recognizer.recognitionTask(with:request){[weak self] result,error in
            DispatchQueue.main.async{
                guard let self,self.current==slot else{return}
                if let result {
                    self.latest=result.bestTranscription.formattedString
                    if result.isFinal {self.complete();return}
                    if !self.ending{
                        self.pause?.cancel()
                        let timeout=DispatchWorkItem{[weak self] in
                            guard let self,self.current==slot else{return}
                            self.finish()
                        }
                        self.pause=timeout
                        DispatchQueue.main.asyncAfter(deadline:.now()+2.3,execute:timeout)
                    }
                }
                if error != nil {self.complete(self.latest.isEmpty ? "Не удалось распознать речь" : "")}
            }
        }
        do{engine.prepare();try engine.start()}catch{complete("Не удалось включить микрофон")}
    }
    private func endAudio(){
        if let engine {
            engine.stop()
            engine.inputNode.removeTap(onBus:0)
            request?.endAudio()
            self.engine=nil
        }
        pause?.cancel();pause=nil
    }
    func pauseIfRecording(){if engine != nil{finish()}}
    func finish(){
        if engine==nil{if !ending{complete()};return}
        ending=true
        endAudio()
        let slot=current
        DispatchQueue.main.asyncAfter(deadline:.now()+1.6){[weak self] in
            guard let self,self.current==slot else{return}
            self.complete()
        }
    }
    func cancel(){latest="";complete()}
    private func complete(_ message:String=""){
        current=UUID()
        endAudio()
        task?.cancel();task=nil;request=nil;recognizer=nil
        let handler=onResult,text=latest
        latest="";onResult=nil;ending=false
        handler?(text,message)
    }
}
