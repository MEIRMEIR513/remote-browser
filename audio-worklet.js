class RemoteAudioProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.queue = [];
    this.offset = 0;
    this.primed = false;
    this.port.onmessage = (event) => {
      const message = event.data || {};
      if (message.type === 'pcm' && message.buffer) {
        this.queue.push(new Float32Array(message.buffer));
        while (this.queue.length > 100) { this.queue.shift(); this.offset = 0; }
      } else if (message.type === 'flush') {
        this.queue.length = 0;
        this.offset = 0;
        this.primed = false;
      }
    };
  }
  process(_inputs, outputs) {
    const output = outputs[0];
    const left = output[0];
    const right = output[1] || output[0];
    left.fill(0);
    right.fill(0);
    if (!this.primed) {
      if (this.queue.length < 10) return true;
      this.primed = true;
      this.port.postMessage({ type: 'primed' });
    }
    let written = 0;
    while (written < left.length && this.queue.length) {
      const chunk = this.queue[0];
      const frames = Math.floor(chunk.length / 2);
      const count = Math.min(left.length - written, frames - this.offset);
      for (let i = 0; i < count; i++) {
        left[written + i] = chunk[(this.offset + i) * 2];
        right[written + i] = chunk[(this.offset + i) * 2 + 1];
      }
      written += count;
      this.offset += count;
      if (this.offset >= frames) { this.queue.shift(); this.offset = 0; }
    }
    if (written < left.length) {
      this.primed = false;
      this.port.postMessage({ type: 'underrun' });
    }
    return true;
  }
}
registerProcessor('remote-audio-processor', RemoteAudioProcessor);
