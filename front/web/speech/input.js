// Local mode reuses only the decoder. Each press owns its microphone stream.
// Browser dictation may use the platform's speech service.
(() => {
  const select = document.querySelector('#speech-mode');
  const liveAudio = window.AudioContext && (window.AudioWorkletNode || AudioContext.prototype.createScriptProcessor);
  const recordedAudio = window.MediaRecorder && window.OfflineAudioContext;
  const available = !!(navigator.mediaDevices?.getUserMedia && (liveAudio || recordedAudio) &&
    window.Worker && window.WebAssembly && window.DecompressionStream);
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const nativeAvailable = !!(window.SpeechRecognition || window.webkitSpeechRecognition);
  const modeKey = 'baby_record_voice_mode';
  // Use the browser's live dictation API on a cold start, including iOS.
  // Never switch a user's explicit local-only choice to a network recognizer.
  let usedBrowser = false;
  const saved = localStorage.getItem(modeKey);
  select.value = !nativeAvailable ? 'device' : !available ? 'system' :
    ['device','system'].includes(saved) ? saved : 'auto';
  if (available && nativeAvailable) document.querySelector('#speech-setting').classList.remove('hidden');
  select.onchange = () => {
    usedBrowser = false;
    localStorage.setItem(modeKey,select.value);
    if (select.value === 'system') resetDecoder();
    else {
      preparationStatus(statusText, statusFailed);
      prepareVoice(true);
    }
  };
  let decoder, loadTimer, stallTimer, ready = false, active, nextId = 0;
  const preparation = document.querySelector('#speech-preparation');
  const message = document.querySelector('#speech-progress');
  const retry = document.querySelector('#speech-retry');
  const switchMode = document.querySelector('#speech-browser');
  const mic = document.querySelector('#voice-button');

  let statusText = '', statusFailed = false;
  function preparationStatus(text = '', failed = false) {
    mic.dataset.localReady = String(ready);
    statusText = text;
    statusFailed = failed;
    // Loading in auto mode must never disable the browser recognizer or
    // overwrite the label of a press that is already in progress.
    if (!preparation || mic.getAttribute('aria-pressed') === 'true') return;
    if (select.value !== 'device') text = '';
    preparation.classList.toggle('hidden',!text);
    message.textContent = text;
    retry.hidden = !failed;
    switchMode.hidden = !nativeAvailable;
    mic.disabled = !!text;
    mic.querySelector('span').textContent = text ? (failed ? '未就绪' : '准备中…') : '按住说话';
  }

  if (retry) retry.onclick = () => prepareVoice(true);
  if (switchMode) switchMode.onclick = () => {
    select.value = 'system';
    select.onchange();
  };

  function resetDecoder() {
    clearTimeout(loadTimer);
    clearTimeout(stallTimer);
    decoder?.terminate();
    decoder = null;
    ready = false;
    preparationStatus();
  }

  function prepare() {
    if (decoder) return;
    const worker = new Worker('/speech/worker.js',{type:'module'});
    decoder = worker;
    const fail = () => {
      if (decoder !== worker) return;
      active?.onerror({error:'model'});
      resetDecoder();
      preparationStatus('本机语音准备失败，可重试',true);
    };
    worker.onerror = fail;
    const watch = () => {
      clearTimeout(stallTimer);
      stallTimer = setTimeout(fail,15000);
    };
    preparationStatus('正在准备本机语音…');
    watch();
    loadTimer = setTimeout(fail,60000);
    worker.onmessage = ({data}) => {
      if (decoder !== worker) return;
      if (data.failed) return fail();
      if (data.progress != null && !ready) {
        watch();
        preparationStatus(data.progress >= 100 ? '正在启动本机识别…' : '下载中文语音包 ' + data.progress + '%');
        active?.onprogress?.();
        return;
      }
      if (data.ready) {
        clearTimeout(loadTimer);
        clearTimeout(stallTimer);
        ready = true;
        preparationStatus();
        active?.flush();
        active?.onmodechange?.();
      } else if (active?.id === data.id) active.result(data);
      else if (data.final && data.text && data.id === active?.previousId) {
        // Worker messages stay in order. Complete the preceding phrase before
        // the first audio result for a second press on the same draft.
        active.completePrevious(data.text);
      }
    };
  }

  // Prepare only public decoder assets. Never open a stream or an audio
  // context before the press. Start before the account request, including
  // on the login page, and reuse the same worker across all chat sessions.
  function prepareVoice(manual = false) {
    if (!available || select.value === 'system' || document.hidden || decoder) return;
    if (!navigator.onLine) return preparationStatus('请联网准备本机语音',true);
    if (!manual && navigator.connection?.saveData) return preparationStatus('节省流量模式，语音包未下载',true);
    try { prepare(); } catch {
      resetDecoder();
      preparationStatus('本机语音准备失败，可重试',true);
    }
  }

  const stopTracks = stream => stream?.getTracks().forEach(track => track.stop());

  class DeviceSpeech {
    id = ++nextId;
    queue = [];
    get preparing() { return ready ? '' : statusText; }
    get pendingId() { return this.stopped ? this.id : null; }
    get pendingAudio() { return this.stopped && !this.started ? this : null; }
    get needed() { return active === this || active?.previousAudio === this; }

    get capturing() { return active === this && !this.stopped; }

    async requestStream() {
      const open = () => navigator.mediaDevices.getUserMedia({audio:{channelCount:1},video:false});
      try { return await open(); }
      catch (error) {
        // The previous iOS capture may still be releasing its audio route.
        // Never retry denied permissions, or request audio after release.
        if (!['NotReadableError','AbortError'].includes(error.name)) throw error;
        await new Promise(resolve => setTimeout(resolve,150));
        return this.capturing ? open() : null;
      }
    }

    start() {
      active = this;
      // Request the microphone directly in the user gesture. Neither network
      // requests nor a pending AudioContext.resume() should block capture.
      const mic = this.requestStream();
      const worklet = this.openAudio();
      mic.then(stream => {
        if (!this.capturing) return stopTracks(stream);
        this.stream = stream;
        stream.getAudioTracks()[0].onended = () => {
          if (this.capturing) this.onerror({error:'audio-capture'});
        };
        // Capture from the first available instant, even if WebKit has
        // suspended the worklet. Discard this backup on the first live PCM.
        if (recordedAudio) {
          try { this.startBackup(); } catch { this.backup = null; }
        }
        if (this.backup) this.onaudiostart();
        this.startTimer = setTimeout(() => this.tryLiveFallback(), 120);
        worklet.then(loaded => {
          if (!this.capturing || this.recording || this.processor) return;
          if (!loaded) return this.tryLiveFallback();
          this.connectAudio();
        }).catch(() => this.tryLiveFallback());
      }).catch(error => {
        if (this.capturing) this.onerror({error:error.name === 'NotAllowedError' ? 'not-allowed' : 'audio-capture'});
      });
    }

    async openAudio() {
      if (!liveAudio) return false;
      try {
        const context = this.context = new AudioContext();
        context.resume().catch(() => {});
        await context.audioWorklet.addModule('/speech/capture.js');
        return true;
      } catch { return false; }
    }

    connectAudio() {
      const context = this.context;
      if (context.state !== 'running') context.resume().catch(() => {});
      this.source = context.createMediaStreamSource(this.stream);
      this.node = new AudioWorkletNode(context,'voice-capture');
      this.node.onprocessorerror = () => {
        if (this.rate) this.onerror({error:'audio-capture'});
        else this.tryLiveFallback();
      };
      this.node.port.onmessage = ({data}) => this.receive(data);
      this.source.connect(this.node).connect(context.destination);
    }

    // A slow worklet download should not turn a whole utterance into a
    // post-release clip. WebKit can still supply live PCM on the main thread.
    tryLiveFallback() {
      if (!this.capturing || this.recording || this.rate || this.processor) return;
      const ctx = this.context;
      if (!ctx?.createScriptProcessor) return this.recordInstead();
      clearTimeout(this.startTimer);
      try {
        this.source?.disconnect();
        if (this.node) {
          this.node.port.close();
          this.node.disconnect();
          this.node = null;
        }
        this.source ||= ctx.createMediaStreamSource(this.stream);
        this.processor = ctx.createScriptProcessor(1024,1,1);
        this.processor.onaudioprocess = event => this.receive(event.inputBuffer.getChannelData(0).slice());
        this.source.connect(this.processor).connect(ctx.destination);
        this.startTimer = setTimeout(() => this.recordInstead(),300);
      } catch { this.recordInstead(); }
    }

    receive(data) {
      if (!this.capturing || this.recording) return;
      if (!this.rate) {
        clearTimeout(this.startTimer);
        // A reopened Web Audio graph can deliver only zero-filled frames.
        // Keep the independent recording until we actually receive a signal.
        if (this.backup && !data.some(sample => sample !== 0)) {
          if (this.queue.length >= 8) this.queue.shift();
          this.queue.push(data);
          return;
        }
        this.rate = this.context.sampleRate;
        this.flush();
        if (this.backup) this.discardBackup();
        else this.onaudiostart();
      }
      if (this.started) this.send(data);
      else this.queue.push(data);
    }

    startBackup() {
      const recorder = new MediaRecorder(this.stream);
      const parts = [];
      recorder.ondataavailable = event => {
        if (this.needed && this.recording === recorder && event.data.size) parts.push(event.data);
      };
      recorder.onerror = () => {
        if (this.recording === recorder) this.recordingError('audio-capture');
        if (this.backup === recorder) this.backup = null;
      };
      recorder.onstop = () => {
        if (!this.needed || this.recording !== recorder) return;
        if (!this.stopped) return this.onerror({error:'audio-capture'});
        this.decodeRecording(new Blob(parts,{type:recorder.mimeType}));
      };
      recorder.start();
      this.backup = recorder;
    }

    discardBackup() {
      const recorder = this.backup;
      this.backup = null;
      if (recorder?.state === 'recording') recorder.stop();
    }

    recordInstead() {
      if (!this.capturing || this.recording || this.rate) return;
      clearTimeout(this.startTimer);
      this.closeAudio();
      if (!this.backup) return this.onerror({error:'audio-capture'});
      this.recording = this.backup;
      this.queue = []; // Any silent lead-in is already in the recorded clip.
      this.backup = null;
      this.onmodechange?.();
    }

    async decodeRecording(blob) {
      try {
        const offline = new OfflineAudioContext(1,1,16000);
        const buffer = await offline.decodeAudioData(await blob.arrayBuffer());
        if (!this.needed) return;
        this.rate = buffer.sampleRate;
        this.queue.push(buffer.getChannelData(0).slice());
        if (ready) active.flush();
      } catch {
        this.recordingError('decode');
      }
    }

    recordingError(error) {
      if (active === this) this.onerror({error});
      else if (active?.previousAudio === this) {
        active.previousAudio = null;
        if (ready) active.flush();
      }
    }

    send(samples) {
      decoder.postMessage({id:this.id, action:'audio', samples},[samples.buffer]);
    }

    flush() {
      if (!ready) return;
      // A previous press may still be decoding its in-memory clip. Queue the
      // next press's PCM until both can be sent to the worker in order.
      if (this.previousAudio) {
        if (!this.previousAudio.rate) return;
        this.previousAudio.flush();
        this.previousAudio = null;
      }
      if (!this.rate || this.started) return;
      this.started = true;
      decoder.postMessage({id:this.id, action:'start', sampleRate:this.rate});
      for (const packet of this.queue) this.send(packet);
      this.queue = [];
      if (this.stopped) decoder.postMessage({id:this.id, action:'stop'});
    }

    result({text,final}) {
      // Once the finger lifts, skip interim guesses from queued packets.
      // A recorded clip in particular is decoded entirely after release.
      if (this.stopped && !final) return;
      if (text) this.onresult({results:[Object.assign([{transcript:text}],{isFinal:final})]});
      if (final && active === this) {
        active = null;
        this.onend();
      }
    }

    closeAudio() {
      this.source?.disconnect();
      if (this.node) {
        this.node.port.close();
        this.node.disconnect();
      }
      if (this.processor) {
        this.processor.onaudioprocess = null;
        this.processor.disconnect();
        this.processor = null;
      }
      this.context?.close().catch(() => {});
      this.context = this.node = this.source = null;
    }

    release() {
      this.stopped = true;
      clearTimeout(this.startTimer);
      try {
        this.discardBackup();
        if (this.recording?.state === 'recording') this.recording.stop();
      } finally {
        stopTracks(this.stream);
        this.stream = null;
        this.closeAudio();
      }
    }

    stop() {
      // A short press may finish before the first worklet callback.
      if (this.backup) this.recordInstead();
      this.release();
      this.onaudioend();
      if (this.started) decoder.postMessage({id:this.id, action:'stop'});
    }

    abort() {
      if (active === this) active = null;
      this.previousAudio = null;
      this.release();
      this.queue = [];
      if (this.started) decoder?.postMessage({id:this.id, action:'cancel'});
    }
  }

  window.voiceEngine = (beginPress = false) => {
    // WebKit can stop returning results on a second browser dictation.
    // Keep the first cold-start press available, then use a fresh local
    // stream even if the worker is still preparing. Draft edits must not
    // reset that choice. Explicit system/local settings remain independent.
    if (ready && select.value !== 'system') return DeviceSpeech;
    if (select.value === 'device') return null;
    if (ios && select.value === 'auto' && usedBrowser) {
      // A stalled download may have been torn down between presses.
      if (beginPress && !decoder) prepareVoice();
      if (decoder) return DeviceSpeech;
    }
    if (beginPress) usedBrowser = true;
    return window.SpeechRecognition || window.webkitSpeechRecognition;
  };
  window.addEventListener('pagehide',resetDecoder);
  window.addEventListener('pageshow',event => { if (event.persisted) prepareVoice(); });
  window.addEventListener('online',() => prepareVoice());
  document.addEventListener('visibilitychange',() => { if (!document.hidden) prepareVoice(); });
  prepareVoice();
})();
