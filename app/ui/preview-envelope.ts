const active = new WeakMap<AudioBufferSourceNode, { gain: AudioParam; at: number }>();
export function onset(source: AudioBufferSourceNode, node: GainNode, at: number) {
  const gain = node.gain,
    level = gain.value;
  active.set(source, { gain, at });
  gain.setValueAtTime(0, at);
  gain.linearRampToValueAtTime(level, at + 0.005);
}
export function releaseVoice(source: AudioBufferSourceNode, now = source.context.currentTime) {
  const voice = active.get(source);
  if (!voice || now <= voice.at) {
    source.stop(now);
    return;
  }
  voice.gain.cancelAndHoldAtTime(now);
  voice.gain.linearRampToValueAtTime(0, now + 0.024);
  source.stop(now + 0.026);
  active.delete(source);
}
