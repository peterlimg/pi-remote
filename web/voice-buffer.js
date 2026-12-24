const SILENCE = .004;
class VoiceBuffer extends AudioWorkletProcessor {
  constructor() {
    super();
    this.samples = new Float32Array(sampleRate * 30);
    this.read = 0;
    this.write = 0;
    this.size = 0;
    this.recording = true;
    this.playing = false;
    this.drained = false;
    this.quiet = 0;
    this.held = [];
    this.sounded = false;
    this.sinceSound = 0;
    this.port.onmessage = ({ data }) => {
      if (data === 'play') this.playing = true;
      if (data === 'stop') this.recording = false;
      if (data === 'dispose') { this.samples.fill(0); this.held = []; this.disposed = true; this.port.close(); }
    };
  }
  append(block) {
    if (this.size + block.length > this.samples.length) {
      this.port.postMessage('overflow');
      return false;
    }
    for (const sample of block) {
      this.samples[this.write] = sample;
      this.write = (this.write + 1) % this.samples.length;
    }
    this.size += block.length;
    return true;
  }
  process(inputs, outputs) {
    if (this.disposed) return false;
    const input = inputs[0]?.[0], output = outputs[0][0];
    if (this.recording && input) {
      // shortcut: fixed silence threshold, so noisy rooms get no catch-up; adapt it to the noise floor if that matters.
      const loud = input.some(sample => Math.abs(sample) > SILENCE);
      this.quiet = loud ? 0 : this.quiet + input.length;
      if (this.quiet > sampleRate * .3 && (!this.playing || this.size)) {
        this.held.push(input.slice());
        if (this.held.length * input.length > sampleRate * .2) this.held.shift();
      } else {
        for (const block of loud ? [...this.held, input] : [input]) if (!this.append(block)) return false;
        this.held = [];
      }
    }
    if (this.playing) {
      for (let i = 0; i < output.length && this.size; i++) {
        output[i] = this.samples[this.read];
        if (Math.abs(output[i]) > SILENCE) { this.sounded = true; this.sinceSound = 0; }
        else if (this.sounded) this.sinceSound++;
        this.samples[this.read] = 0;
        this.read = (this.read + 1) % this.samples.length;
        this.size--;
      }
    }
    if (!this.recording && this.playing && !this.size && !this.drained) {
      this.drained = true;
      this.port.postMessage({ silenceMs: this.sinceSound / sampleRate * 1000 });
      this.port.postMessage('drained');
    }
    return true;
  }
}
registerProcessor('voice-buffer', VoiceBuffer);
