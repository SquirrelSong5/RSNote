import { codeBlock } from './code-block.ts';

// song: the project the person just made, so the request names it.
export function skillPrompt(transcribe: boolean, song?: string) {
  const prompt = song
    ? '我想把「' + song + '」做成《我的世界》里的红石音乐，录音已经导进 RSNote 了。能先帮我扒一下副歌吗？我想听听像不像。'
    : transcribe
      ? '我想把这段音乐做成《我的世界》里面的红石音乐。能先帮我扒一下副歌吗？我想听听像不像。'
      : '我在做这首歌的红石音乐，MIDI 已经导进来了，可一到副歌就听不清主旋律了。能帮我调调伴奏吗？';
  const block = codeBlock(prompt, '复制示例');
  block.classList.add('skill-prompt');
  return block;
}
