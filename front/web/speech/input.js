// On iPhone, use a fresh microphone stream for each press. Only the decoder
// is reused. PCM is passed to a same-origin worker, never to an HTTP endpoint.
(() => {
  const select = document.querySelector('#speech-mode');
  const available = !!(navigator.mediaDevices?.getUserMedia && window.AudioContext &&
    window.AudioWorkletNode && window.Worker && window.WebAssembly && window.DecompressionStream);
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const nativeAvailable = !!(window.SpeechRecognition || window.webkitSpeechRecognition);
  const modeKey = 'baby_record_voice_mode';
  select.value = !nativeAvailable ? 'device' : localStorage.getItem(modeKey) || (ios ? 'device' : 'system');
  if (available && nativeAvailable) document.querySelector('#speech-setting').classList.remove('hidden');
  select.onchange = () => localStorage.setItem(modeKey,select.value);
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

  const stopTracks = stream => stream?.getTracks().forEach(track => track.stop());

  class DeviceSpeech {
    id = ++nextId;
    queue = [];
    get loading() { return !ready; }
    get pendingId() { return this.stopped && this.started ? this.id : null; }

    start() {
      active = this;
      prepare();
      const context = this.context = new AudioContext();
      const mic = navigator.mediaDevices.getUserMedia({audio:{channelCount:1},video:false})
        .then(stream => {
          // iOS can grant permission after the user has already released.
          if (active !== this || this.stopped) return stopTracks(stream);
          this.stream = stream;
          stream.getAudioTracks()[0].onended = () => {
            if (active === this && !this.stopped) this.onerror({error:'audio-capture'});
          };
        });
      Promise.all([mic, context.resume(), context.audioWorklet.addModule('/speech/capture.js')])
        .then(() => {
          if (active !== this || this.stopped) return;
          this.source = context.createMediaStreamSource(this.stream);
          this.node = new AudioWorkletNode(context,'voice-capture');
          this.node.onprocessorerror = () => this.onerror({error:'audio-capture'});
          this.node.port.onmessage = ({data}) => {
            if (active !== this || this.stopped) return;
            if (ready) this.send(data);
            else this.queue.push(data);
          };
          this.source.connect(this.node).connect(context.destination);
          this.rate = context.sampleRate;
          if (ready) this.flush();
          this.onaudiostart();
        }).catch(error => {
          if (active === this) this.onerror({error:error.name === 'NotAllowedError' ? 'not-allowed' : 'audio-capture'});
        });
    }

    send(samples) {
      decoder.postMessage({id:this.id, action:'audio', samples},[samples.buffer]);
    }

    flush() {
      if (!this.rate || this.started) return;
      this.started = true;
      decoder.postMessage({id:this.id, action:'start', sampleRate:this.rate});
      for (const packet of this.queue) this.send(packet);
      this.queue = [];
      if (this.stopped) decoder.postMessage({id:this.id, action:'stop'});
    }

    result({text,final}) {
      if (text) this.onresult({results:[Object.assign([{transcript:text}],{isFinal:final})]});
      if (final && active === this) {
        active = null;
        this.onend();
      }
    }

    release() {
      this.stopped = true;
      stopTracks(this.stream);
      this.stream = null;
      this.source?.disconnect();
      if (this.node) {
        this.node.port.close();
        this.node.disconnect();
      }
      this.context?.close().catch(() => {});
      this.context = this.node = this.source = null;
    }

    stop() {
      this.release();
      this.onaudioend();
      if (this.started) decoder.postMessage({id:this.id, action:'stop'});
    }

    abort() {
      if (active === this) active = null;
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
