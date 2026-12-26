// On iPhone, use a fresh microphone stream for each press. Only the decoder
// is reused. PCM is passed to a same-origin worker, never to an HTTP endpoint.
(() => {
  const select = document.querySelector('#speech-mode');
  const liveAudio = window.AudioContext && window.AudioWorkletNode;
  const recordedAudio = window.MediaRecorder && window.OfflineAudioContext;
  const available = !!(navigator.mediaDevices?.getUserMedia && (liveAudio || recordedAudio) &&
    window.Worker && window.WebAssembly && window.DecompressionStream);
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const nativeAvailable = !!(window.SpeechRecognition || window.webkitSpeechRecognition);
  const modeKey = 'baby_record_voice_mode';
  select.value = !nativeAvailable ? 'device' : localStorage.getItem(modeKey) || (ios ? 'device' : 'system');
  if (available && nativeAvailable) document.querySelector('#speech-setting').classList.remove('hidden');
  select.onchange = () => {
    localStorage.setItem(modeKey,select.value);
    window.prepareVoice();
  };
  let decoder, loadTimer, ready = false, active, nextId = 0;

  function resetDecoder() {
    clearTimeout(loadTimer);
    decoder?.terminate();
    decoder = null;
    ready = false;
  }

  function prepare() {
    if (decoder) return;
    const worker = new Worker('/speech/worker.js',{type:'module'});
    decoder = worker;
    const fail = () => {
      if (decoder !== worker) return;
      resetDecoder();
      active?.onerror({error:'model'});
    };
    worker.onerror = fail;
    loadTimer = setTimeout(fail,90000);
    worker.onmessage = ({data}) => {
      if (decoder !== worker) return;
      if (data.failed) return fail();
      if (data.ready) {
        clearTimeout(loadTimer);
        ready = true;
        active?.flush();
        active?.onmodelready();
      } else if (active?.id === data.id) active.result(data);
      else if (data.final && data.text && data.id === active?.previousId) {
        // Worker messages stay in order. Complete the preceding phrase before
        // the first audio result for a second press on the same draft.
        active.completePrevious(data.text);
      }
    };
  }

  // Prepare only public decoder assets. Never open a stream or an audio
  // context before the press. A failed warm-up is retried on demand.
  window.prepareVoice = () => {
    if (!available || select.value !== 'device' || document.hidden ||
        !navigator.onLine || navigator.connection?.saveData) return;
    try { prepare(); } catch { resetDecoder(); }
  };

  const stopTracks = stream => stream?.getTracks().forEach(track => track.stop());

  class DeviceSpeech {
    id = ++nextId;
    queue = [];
    get loading() { return !ready; }
    get pendingId() { return this.stopped ? this.id : null; }
    get pendingAudio() { return this.stopped && !this.started ? this : null; }
    get needed() { return active === this || active?.previousAudio === this; }

    get capturing() { return active === this && !this.stopped; }

    start() {
      active = this;
      // Request the microphone directly in the user gesture. Neither network
      // requests nor a pending AudioContext.resume() should block capture.
      const mic = navigator.mediaDevices.getUserMedia({audio:{channelCount:1},video:false});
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
        this.startTimer = setTimeout(() => this.recordInstead(), 160);
        worklet.then(loaded => {
          if (!this.capturing || this.recording) return;
          if (!loaded) return this.recordInstead();
          this.connectAudio();
        }).catch(() => this.recordInstead());
        prepare();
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
        else this.recordInstead();
      };
      this.node.port.onmessage = ({data}) => {
        if (!this.capturing || this.recording) return;
        if (!this.rate) {
          clearTimeout(this.startTimer);
          this.rate = context.sampleRate;
          if (ready) this.flush();
          if (this.backup) this.discardBackup();
          else this.onaudiostart();
        }
        if (this.started) this.send(data);
        else this.queue.push(data);
      };
      this.source.connect(this.node).connect(context.destination);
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

  window.voiceEngine = () => {
    if (available && select.value === 'device') return DeviceSpeech;
    return window.SpeechRecognition || window.webkitSpeechRecognition;
  };
  window.addEventListener('pagehide',resetDecoder);
})();
