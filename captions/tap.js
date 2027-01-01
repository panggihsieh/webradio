// 把電台聲音混成單聲道，每 0.2 秒送出一段
class Tap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chunk = new Float32Array(3200);
    this.at = 0;
  }
  process([channels]) {
    const length = channels[0]?.length || 0;
    for (let i = 0; i < length; i++) {
      let sum = 0;
      for (const channel of channels) sum += channel[i];
      this.chunk[this.at++] = sum / channels.length;
      if (this.at === this.chunk.length) {
        this.port.postMessage(this.chunk, [this.chunk.buffer]);
        this.chunk = new Float32Array(3200);
        this.at = 0;
      }
    }
    return true;
  }
}
registerProcessor("tap", Tap);
