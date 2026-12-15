import { voices } from './catalog.js';
import type { CircuitBlock, CircuitPlan, CircuitPosition } from './circuit.ts';
import { writeIntroStructures } from './circuit-nbt.ts';
import { baseId } from './circuit-check.ts';
import { requireTarget } from './schematic.ts';
import { pitch } from './score.js';
import { midi } from './pitch.ts';
import { selectSample } from './multisample.ts';
import { gzip, soundId } from '../ui/engineering-data.ts';
import { boundRecording, circuitNeedsSoundPack, eventUsesHead, recordingIdentity } from './circuit-sound.ts';
import type { Sample } from './samples.ts';

type Source = {
  tracks: { name: string }[];
  samples?: Partial<Sample>[];
};
const key = ({ x, y, z }: CircuitPosition) => [x, y, z].join(',');
const clean = (s: string) => s.replace(/[\r\n\t]/g, ' ');

// Keep a physical witness from the final route. Re-planning just the representatives
// could allocate different extension slots or choose another head texture namespace.
export async function introFiles(plan: CircuitPlan, project: Source) {
  requireTarget(plan, plan.gameVersion);
  const recordings = new Map<string, ReturnType<typeof recording>>();
  const recordingKey = (s: CircuitBlock['sound']) =>
    s.event + '/' + (s.recording ? s.midi + '/' + recordingIdentity(s.recording) : '');
  function recording(s: CircuitBlock['sound']) {
    if (plan.pureVanilla || s.vanilla) return undefined;
    if (s.recording) {
      const sample = boundRecording(project.samples ?? [], s);
      return {
        name: sample.name,
        sourceHash: sample.sha256,
        recordedDurationMs: sample.recordedDurationMs,
        layer: sample.layer,
        root: s.midi,
        center: s.midi,
        shift: 0,
        kind: 'original',
        unpitched: sample.unpitched,
      };
    }
    const center = midi(12 + s.shift, s.i);
    const { sample, root, shift, kind } = selectSample(
      project.samples,
      s.i,
      s.sampleTarget ?? center,
      center,
    );
    return sample
      ? {
          name: sample.name,
          sourceHash: sample.sha256,
          root,
          center,
          shift,
          kind,
          unpitched: sample.unpitched,
        }
      : undefined;
  }
  const groups = new Map<string, CircuitBlock[]>();
  for (const b of plan.blocks)
    if (b.id === 'note_block') {
      if (!b.sound) throw Error('缺少声音事件，请从工程重新生成线路。');
      const s = b.sound;
      const key = recordingKey(s);
      if (!recordings.has(key)) recordings.set(key, recording(s));
      const sample = recordings.get(key);
      const id = s.recording
        ? 'recording/' + s.event
        : [s.i, s.slot, eventUsesHead(s, plan.range), sample?.root].join('/');
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push(b);
    }
  if (!groups.size) throw Error('当前线路没有可展示的音色。');
  const ordered = [...groups.values()].sort(
    ([a], [b]) => a.i - b.i || a.sound.shift - b.sound.shift,
  );
  const hasHeads = ordered.some(([b]) => eventUsesHead(b.sound, plan.range));
  const blocks: CircuitBlock[] = [];
  const size = {
    x: 6 * (Math.min(8, ordered.length) - 1) + 1,
    y: hasHeads ? 4 : 3,
    z: 8 * Math.floor((ordered.length - 1) / 8) + 2,
  };
  const selected = ordered.map((group) => {
    group.sort((a, b) => a.sound.midi - b.sound.midi || a.t - b.t || a.r - b.r);
    return group[Math.floor((group.length - 1) / 2)];
  });
  const columns = new Set(selected.map((b) => b.x + ',' + b.z));
  const cells = new Map<string, CircuitBlock>();
  for (const b of plan.blocks) if (columns.has(b.x + ',' + b.z)) cells.set(key(b), b);
  const stations = ordered.map((group, index) => {
    const n = selected[index],
      s = n.sound;
    const base = cells.get(key({ ...n, y: n.y - 1 }));
    const head = cells.get(key({ ...n, y: n.y + 1 }));
    const usesHead = eventUsesHead(s, plan.range);
    if (
      base?.id !== baseId(s.slot) ||
      n.props.note !== String(s.clicks) ||
      (usesHead ? head?.id !== 'player_head' || head.sound?.event !== s.event : !!head)
    )
      throw Error('音符盒与底座、调音或头颅事件不匹配。');
    const x = (index % 8) * 6,
      z = Math.floor(index / 8) * 8;
    const note = { x, y: 2, z },
      button = { x, y: 2, z: z + 1 };
    const stone = (y: number, z: number) => ({ x, y, z, id: 'stone', props: {} });
    blocks.push(
      stone(0, z),
      { ...base, x, y: 1, z },
      { ...n, ...note },
      stone(0, z + 1),
      stone(1, z + 1),
      {
        ...button,
        id: 'stone_button',
        props: { face: 'floor', facing: 'south', powered: 'false' },
      },
    );
    if (usesHead) blocks.push({ ...head, x, y: 3, z });
    const tracks = [...new Set(group.map((b) => b.r))]
      .sort((a, b) => a - b)
      .map((r) => ({ r, name: project.tracks[r]?.name ?? '' }));
    const voice = voices[s.i];
    const sample = recordings.get(recordingKey(s));
    return {
      number: index + 1,
      voice: voice.id,
      name: sample?.name || voice.name,
      base: base.id,
      baseName: voices[s.slot].label,
      sample,
      tracks,
      hits: group.length,
      minMidi: group[0].sound.midi,
      maxMidi: group.at(-1).sound.midi,
      pitch: pitch(s.k, s.i),
      event: soundId(n),
      sound: s,
      source: { x: n.x, y: n.y, z: n.z },
      note,
      button,
      sameVoice: selected.flatMap((other, j) => (j !== index && other.i === s.i ? [j + 1] : [])),
      sameBase: selected.flatMap((other, j) =>
        j !== index && other.sound.slot === s.slot ? [j + 1] : [],
      ),
    };
  });
  const occupied = new Set(blocks.map(key));
  if (
    occupied.size !== blocks.length ||
    blocks.some((b) => b.x >= size.x || b.y >= size.y || b.z >= size.z) ||
    stations.some(
      ({ button }) =>
        blocks.filter(
          (b) =>
            b.id === 'note_block' &&
            b.y === button.y &&
            Math.abs(b.x - button.x) + Math.abs(b.z - button.z) === 1,
        ).length !== 1,
    )
  )
    throw Error('片头按钮与音符盒未独立配对。');
  const tiles = writeIntroStructures({ blocks, size }, plan);
  const structures = tiles.map(({ z }) => ({ file: z ? 'intro_z' + z + '.nbt' : 'intro.nbt', z }));
  const needsPack =
    circuitNeedsSoundPack(plan) ||
    plan.sounds?.issues.some((i) => i.code === 'pack') ||
    stations.some((row) => row.sample);
  const guide = [
    clean(plan.name) + ' · 片头音色表 · Java ' + plan.gameVersion + ' · ' + plan.range,
    '将 intro.nbt 放在独立空地，按原朝向从 +Z 看向 -Z。按钮 XYZ 相对结构原点，沿 +X 逐台拍摄，换行沿 +Z。',
    ...structures.slice(1).map(({ file, z }) => file + ' 放在首片原点沿 +Z 偏移 ' + z + ' 格处。'),
    '按石按钮单独触发，等按钮复位后可重拍。请勿右键音符盒调音。' +
      (size.y === 4 ? '保留已放置的头颅，其余音符盒上方应为空。' : '保持音符盒上方为空。'),
    needsPack ? '请同时启用正片同一线路的音色资源包。' : '使用原版音色。',
    '',
    '台号 | 音色 / 底座 | 代表音 (MIDI) | 音区 MIDI | 按钮 XYZ | 声部 | 复用 | 事件',
    ...stations.map((a) =>
      [
        a.number,
        clean(a.name) + (a.sample ? ' (根音 ' + a.sample.root + ')' : '') +
          (a.sample?.layer ? ' ' + clean(a.sample.layer.articulation) + ' 力度 ' + a.sample.layer.velocity.join('–') : '') +
          (a.sample?.recordedDurationMs ? ' 原录音 ' + a.sample.recordedDurationMs + ' ms' : '') +
          ' / ' + a.baseName,
        a.pitch + ' (' + a.sound.midi + ')',
        a.minMidi + '–' + a.maxMidi,
        key(a.button),
        a.tracks.map((t) => t.r + 1 + ' ' + clean(t.name)).join('、'),
        [
          a.sameVoice.length ? '同音色 ' + a.sameVoice.join(',') : '',
          a.sameBase.length ? '同底座 ' + a.sameBase.join(',') : '',
        ]
          .filter(Boolean)
          .join(' · ') || '—',
        a.event,
      ].join(' | '),
    ),
  ].join('\r\n');
  const manifest = {
    name: plan.name,
    range: plan.range,
    soundMode: plan.sounds?.soundMode,
    soundScheme: plan.sounds?.soundScheme,
    gameVersion: plan.gameVersion,
    needsPack: !!needsPack,
    size,
    structures,
    stations,
  };
  const encode = new TextEncoder();
  const files: Record<string, Uint8Array> = {
    'intro.json': encode.encode(JSON.stringify(manifest, null, 2)),
    'intro.txt': encode.encode(guide),
  };
  for (const [i, tile] of tiles.entries()) files[structures[i].file] = await gzip(tile.bytes);
  return { manifest, files };
}
