import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { unzipSync } from 'fflate';
import { run as show } from '../cli/show.ts';
import { buildCircuit } from '../domain/circuit.ts';
import { blank, clip, note, uid } from '../domain/score.js';
import { type Screen, type ShowPatch } from '../domain/show.ts';
import { renderShow } from '../domain/show-render.ts';
import { sceneFor } from '../domain/show-scene.ts';

const ffmpeg = process.env.RSNOTE_TEST_FFMPEG;
const ffprobe = process.env.RSNOTE_TEST_FFPROBE;
assert.ok(
  ffmpeg && ffprobe && isAbsolute(ffmpeg) && isAbsolute(ffprobe),
  'Set explicit FFmpeg and FFprobe paths',
);
const dir = mkdtempSync(join(tmpdir(), 'rsnote-video-evidence-'));
const profile = join(dir, 'profile');
mkdirSync(profile);
const cliPath = resolve('cli/main.js');
const local = (name: string) => join(dir, name);
const json = (name: string, value: unknown) =>
  writeFileSync(local(name), JSON.stringify(value, null, 2));
const frames = 40;
const beats = [10, 20, 30];

function command(exe: string, args: string[]) {
  const r = spawnSync(exe, args, {
    cwd: dir,
    windowsHide: true,
    maxBuffer: 24 * 1024 * 1024,
    env: { ...process.env, RSNOTE_PROFILE: profile },
  });
  assert.equal(r.status, 0, r.error?.message ?? r.stderr.toString());
  return r.stdout;
}
const cli = (...args: string[]) =>
  JSON.parse(command(process.execPath, [cliPath, ...args, '--json']).toString());
const encode = (...args: string[]) =>
  command(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-n', ...args]);

// An original moving outline, two slanted strokes, and a one-frame white beat marker.
function geometry(width: number, height: number) {
  const data = Buffer.alloc(frames * width * height * 3);
  for (let t = 0, i = 0; t < frames; t++) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++, i += 3) {
        const u = (x + 0.5) / width,
          v = (y + 0.5) / height;
        const moving = Math.abs(u - (0.26 + (0.5 * t) / (frames - 1))) * 1.6 + Math.abs(v - 0.49);
        const line = Math.abs(v - (0.22 + 0.45 * u));
        const rgb =
          beats.includes(t) && u > 0.65 && v < 0.38
            ? [255, 255, 255]
            : Math.abs(moving - 0.25) < 0.033
              ? [246, 161, 66]
              : line < 0.018 || Math.abs(v - (0.82 - 0.25 * u)) < 0.022
                ? [67, 218, 202]
                : [21, 36, 64];
        data.set(rgb, i);
      }
    }
  }
  return data;
}

const project = {
  ...blank(),
  revision: uid(),
  name: '视频同步节拍',
  buildLayout: 'straight' as const,
  gameVersion: '26.1.2',
};
project.tracks[0].i = 9;
project.tracks[0].clips.push(
  clip(
    0,
    20,
    beats.map((t) => note(t / 2, 9, 12)),
  ),
);
json('source.rsn', { format: 'RSNote-prototype-1', project });
const layout: ShowPatch = {
  version: 1,
  views: [
    { id: 'fixed', position: [{ t: 0, v: [10, 3, 14] }], look: [{ t: 0, v: [0, 2, 0] }], fov: 34 },
    {
      id: 'move',
      position: [
        { t: 0, v: [4, 3, 14] },
        { t: 39, v: [19, 3, 14] },
      ],
      look: [
        { t: 0, v: [14, 4, 0] },
        { t: 39, v: [-16, 4, 0] },
      ],
      fov: 38,
    },
  ],
  layers: [
    {
      id: 'foreground',
      at: [12, 2.4, 1],
      life: [0, frames],
      color: '#ff798a',
      radius: 0.95,
      points: [[0, 0, 0]],
    },
  ],
  screen: {
    id: 'screen',
    at: [15.5, 1.7, -4],
    width: 9,
    height: 4.5,
    color: '#456586',
    rotate: [0, 24, 0],
  },
};
const improved: Screen = {
  ...layout.screen,
  at: [10, 5.8, -3],
  width: 7.2,
  height: 3.6,
  rotate: [0, -12, 0],
  crop: [0.05, 0.05, 0.9, 0.9],
};
const plan = buildCircuit(project, { layout: 'straight' });

function prepare(name: string, patch: ShowPatch, width?: number, height?: number) {
  json(`${name}-layout.json`, patch);
  let patchPath = `${name}-layout.json`;
  if (width && height) {
    const original = geometry(width, height);
    writeFileSync(local(`${name}-source.rgb`), original);
    encode(
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      '-s',
      `${width}x${height}`,
      '-framerate',
      '20',
      '-i',
      `${name}-source.rgb`,
      '-an',
      '-c:v',
      'ffv1',
      `${name}-source.mkv`,
    );
    encode(
      '-i',
      `${name}-source.mkv`,
      '-an',
      '-c:v',
      'rawvideo',
      '-threads',
      '1',
      '-pix_fmt',
      'rgb24',
      '-f',
      'rawvideo',
      `${name}.rgb`,
    );
    assert.deepEqual(readFileSync(local(`${name}.rgb`)), original);
    patchPath = `${name}-patch.json`;
    cli(
      'show',
      'video',
      `${name}.rgb`,
      '--patch',
      `${name}-layout.json`,
      '--width',
      String(width),
      '--height',
      String(height),
      '--start',
      '0',
      '--step',
      '1',
      '--out',
      patchPath,
    );
  }
  cli(
    'show',
    'propose',
    'source.rsn',
    '--revision',
    project.revision,
    '--patch',
    patchPath,
    '--out',
    `${name}-review.json`,
  );
  cli('show', 'apply', 'source.rsn', '--proposal', `${name}-review.json`, '--out', `${name}.rsn`);
  const review = cli('show', 'review', `${name}.rsn`, '--start', '0', '--end', String(frames));
  const saved = JSON.parse(readFileSync(local(`${name}.rsn`), 'utf8')).project;
  const scene = sceneFor(plan, saved.show);
  for (let t = 0; t < 15; t++) renderShow(scene, 'move', t);
  const elapsed: number[] = [];
  for (let pass = 0; pass < 3; pass++)
    for (const seat of scene.views)
      for (let t = 0; t < frames; t++) {
        const start = performance.now();
        renderShow(scene, seat.id, t);
        elapsed.push(performance.now() - start);
      }
  elapsed.sort((a, b) => a - b);
  for (const row of review.summary) {
    const strips = review.rows.filter((f) => f.seat === row.id);
    row.maxClip = Math.max(...strips.map((r) => r.screen.clipFraction ?? 0));
    row.maxSolidBlockedPx = Math.max(...strips.map((r) => r.screen.solidBlockedPx));
    row.maxFrontDotPx = Math.max(...strips.map((r) => r.screen.frontDotPx));
  }
  for (const seat of scene.views) {
    cli(
      'show',
      'frame',
      `${name}.rsn`,
      '--seat',
      seat.id,
      '--tick',
      '20',
      '--out',
      `${name}-${seat.id}-20.png`,
    );
  }
  return {
    review,
    timings: {
      samples: elapsed.length,
      p50Ms: elapsed[119],
      p95Ms: elapsed[227],
      maxMs: elapsed.at(-1),
    },
  };
}

const outline = prepare('outline', layout);
const low = prepare('low', { ...layout, screen: improved }, 16, 9);
const before = prepare('before', layout, 160, 90);
const full = prepare('full', { ...layout, screen: improved }, 160, 90);
assert.ok(before.review.summary.some((r) => r.maxClip > 0 || r.maxFrontDotPx > 0));
assert.ok(full.review.summary.every((r) => r.maxClip === 0 && r.minVisible === 1));
cli('export', 'source.rsn', '--out', 'score.wav');
const audio = readFileSync(local('score.wav'));
const rate = audio.readUInt32LE(24);
const audioOnsets: number[] = [];
for (let i = 0; i < (frames * rate) / 20; i++) {
  if (Math.abs(audio.readInt16LE(44 + i * 2)) <= 32) continue;
  audioOnsets.push(i / rate);
  i += rate / 4;
}
assert.equal(audioOnsets.length, beats.length);

for (const name of ['low', 'full']) {
  mkdirSync(local(`${name}-frames`));
  for (let t = 0; t < frames; t++) {
    await show([
      'frame',
      local(`${name}.rsn`),
      '--seat',
      'move',
      '--tick',
      String(t),
      '--out',
      local(`${name}-frames/${String(t).padStart(3, '0')}.png`),
    ]);
  }
  encode(
    '-framerate',
    '20',
    '-i',
    `${name}-frames/%03d.png`,
    '-i',
    'score.wav',
    '-t',
    '2',
    '-c:v',
    'ffv1',
    '-c:a',
    'pcm_s16le',
    `${name}-preview.mkv`,
  );
}

const time = JSON.parse(
  command(ffprobe, [
    '-v',
    'error',
    '-select_streams',
    'v',
    '-show_frames',
    '-show_entries',
    'frame=pts_time',
    '-of',
    'json',
    'full-preview.mkv',
  ]).toString(),
);
assert.deepEqual(
  time.frames.map((f) => Number(f.pts_time)),
  Array.from({ length: frames }, (_, t) => t / 20),
);
encode('-i', 'full-preview.mkv', '-vn', '-c:a', 'pcm_s16le', '-f', 's16le', 'preview-audio.pcm');
assert.deepEqual(readFileSync(local('preview-audio.pcm')), audio.subarray(44, 44 + 2 * rate * 2));
encode(
  '-i',
  'full-preview.mkv',
  '-an',
  '-c:v',
  'rawvideo',
  '-threads',
  '1',
  '-pix_fmt',
  'rgb24',
  '-f',
  'rawvideo',
  'preview-video.rgb',
);
const video = readFileSync(local('preview-video.rgb'));
const size = 480 * 270 * 3;
const white = Array.from({ length: frames }, (_, t) => {
  let count = 0;
  for (let i = t * size; i < (t + 1) * size; i += 3)
    if (video[i] === 255 && video[i + 1] === 255 && video[i + 2] === 255) count++;
  return count;
});
const visual = white.flatMap((n, t) => (n ? [t] : []));
assert.deepEqual(visual, beats);
const sync = visual.map((tick, i) => ({
  tick,
  ms: (audioOnsets[i] - tick / 20) * 1000,
  whitePixels: white[tick],
}));
assert.ok(sync.every((m) => Math.abs(m.ms) < 1));
json('game.json', {
  version: 1,
  layers: [{ id: 'foreground', kind: 'skip' }],
  calls: [{ t: 10, run: 'isolated:cue', stop: 'isolated:clear' }],
});
const game = cli(
  'stage',
  'export',
  'full.rsn',
  '--game',
  '26.1.2',
  '--show',
  'game.json',
  '--allow-functions',
  '--out',
  'game-cue-only.zip',
);
assert.match(game.show.warnings.join(' '), /屏幕视频仅供预览/);
const pack = unzipSync(readFileSync(local('game-cue-only.zip')));
const functionText = (suffix: string) => {
  const entry = Object.keys(pack).find((key) => key.endsWith(suffix));
  assert.ok(entry, suffix);
  return new TextDecoder().decode(pack[entry]);
};
assert.match(functionText('/timeline.mcfunction'), /matches 10 run function isolated:cue/);
assert.match(functionText('/clear.mcfunction'), /function isolated:clear/);
assert.ok(Object.keys(pack).every((key) => !/\.(rgb|mkv|png)$/.test(key)));

const result = {
  machine: { cpu: cpus()[0].model, os: process.platform, node: process.version },
  outline,
  low,
  before,
  full,
  sync,
  peakRssKiB: process.resourceUsage().maxRSS,
};
json('measurements.json', result);
console.log(dir);
console.log(
  JSON.stringify({
    ...result,
    outline: outline.review.summary,
    low: low.review.summary,
    before: before.review.summary,
    full: full.review.summary,
  }),
);
