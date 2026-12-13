import { state } from './session.js';
import { D } from './media.js';
import { on, esc } from './dom.js';
import { slotSample } from '../domain/voice-slots.ts';
import { voice, base } from '../domain/score.js';
// Stable instrument slots follow the bundled sound bank, independent of track order.
import { voices } from '../domain/catalog.js';
export const customVoice = (i) => slotSample(state.p?.samples, i);
export const voiceName = (i) => customVoice(i)?.name ?? voice[i];
const title = (i) => esc(voiceName(i));
const tint = (i) => voices[i].color;
function instrumentMark(i, size = 20) {
  return (
    '<svg class="instrumentMark" aria-hidden="true" width="' +
    size +
    '" height="' +
    size +
    '" viewBox="0 0 24 24" fill="none" stroke="' +
    tint(i) +
    '" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="' +
    voices[i].icon +
    '"/></svg>'
  );
}
function bankButton(i) {
  return (
    '<button type="button" data-sound="' +
    i +
    '" style="--tone:' +
    tint(i) +
    '" data-tip="' +
    title(i) +
    ' · 底座 ' +
    base[i] +
    '">' +
    instrumentMark(i, 24) +
    '<span>' +
    title(i) +
    '<small>' +
    (customVoice(i) ? '自定义 · ' : '') +
    base[i] +
    '</small></span>' +
    cube(i) +
    '</button>'
  );
}

function cube(i) {
  const [side, top] = D.blocks[i];
  return (
    '<span class="cube" role="img" aria-label="' +
    base[i] +
    '">' +
    [side, side, top].map((url) => '<img draggable="false" alt="" src="' + url + '">').join('') +
    '</span>'
  );
}
export { tint, instrumentMark, bankButton, cube };
