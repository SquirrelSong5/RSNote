import { codeBlock } from './code-block.ts';

export function skillPrompt(transcribe: boolean) {
  const prompt = transcribe
    ? '我想把这段音乐做成《我的世界》里面的红石音乐。能先帮我扒一下副歌吗？我想听听像不像。'
    : '我在做这首歌的红石音乐，MIDI 已经导进来了，可一到副歌就听不清主旋律了。能帮我调调伴奏吗？';
  const block = codeBlock(prompt, '复制示例');
  block.classList.add('skill-prompt');
  return block;
}
