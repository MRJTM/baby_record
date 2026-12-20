// Send short mono packets to the page. The output stays silent.
class VoiceCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.packet = new Float32Array(1024);
    this.used = 0;
  }
  process(inputs) {
    const samples = inputs[0]?.[0];
    if (!samples) return true;
    for (let i = 0; i < samples.length; i++) {
      this.packet[this.used++] = samples[i];
      if (this.used === this.packet.length) {
        this.port.postMessage(this.packet, [this.packet.buffer]);
        this.packet = new Float32Array(1024);
        this.used = 0;
      }
    }
    return true;
  }
}
registerProcessor('voice-capture', VoiceCapture);
