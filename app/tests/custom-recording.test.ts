// 换成录音以后，状态、结构方案、试听和导出的 ZIP 说的是同一件事。
// 全部走真实 CLI 和真实 ZIP，录音是合成的正弦单音，不联网。
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSync } from 'esbuild';
import { strFromU8, unzipSync } from 'fflate';
import { decode, pcm } from '../cli/audio.js';
import { packNeed } from '../domain/pack-need.ts';
import { blank, clip, keyFor, midi, note, track, uid } from '../domain/score.js';
import { planSounds, trackSounds, type SoundRoute, type SoundScheme } from '../domain/sound-plan.ts';
import { makeSample } from '../native/samples.ts';

const cwd = mkdtempSync(join(tmpdir(), 'rsnote-own-recording-'));
test.after(() => rmSync(cwd, { recursive: true, force: true }));
const main = join(cwd, 'main.cjs');
buildSync({ entryPoints: [join(import.meta.dirname, '../cli/main.js')], bundle: true, platform: 'node',
  format: 'cjs', loader: { '.md': 'text' }, outfile: main, logLevel: 'silent' });
const cli = (...args: string[]) => {
  const r = spawnSync(process.execPath, [main, ...args, '--json'], { windowsHide: true, cwd, encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024, env: { ...process.env, RSNOTE_PROFILE: join(cwd, 'profile') } });
  assert.equal(r.status, 0, args.join(' ') + '\n' + (r.stderr || r.stdout));
  return JSON.parse(r.stdout);
};
const hz = (key: number) => 440 * 2 ** ((key - 69) / 12);
const tone = (key: number, seconds = 0.6) => pcm(Float32Array.from({ length: 24000 * seconds },
  (_, j) => 0.4 * Math.sin((j / 24000) * 2 * Math.PI * hz(key))), 24000);
/** MIDI key of a decoded sine. */
async function heardKey(bytes: Uint8Array, speed = 0) {
  const { data, sampleRate } = await decode(Buffer.from(bytes));
  const from = data.findIndex((x: number) => Math.abs(x) > 0.02); // 线路启动有延迟
  const part = data.subarray(from + Math.round(sampleRate * 0.02), from + Math.round(sampleRate * 0.32));
  const crossings = part.reduce((sum, x, j) => sum + Number(x > 0 && part[j - 1] <= 0), 0);
  return 69 + 12 * Math.log2((crossings * sampleRate) / part.length / 440) + speed;
}
const near = (a: number, b: number, text: string) => assert.ok(Math.abs(a - b) < 0.6, `${text}：听到 ${a}，应为 ${b}`);

const written = [60, 67, 72];
const song = (extra = {}) => ({
  ...blank(), name: '换录音', revision: uid(), gameVersion: '26.1.2', buildSoundScheme: 'auto' as SoundScheme,
  tracks: [
    { ...track('主旋律', 0), soundRoute: undefined as SoundRoute | undefined,
      clips: [clip(0, 60, written.map((key, j) => note(j * 10, 0, keyFor(key, 0))))] },
    { ...track('伴奏', 0), clips: [clip(0, 60, [note(4, 0, 12)])] },
  ],
  ...extra,
});
const save = (name: string, project: object) =>
  writeFileSync(join(cwd, name), JSON.stringify({ format: 'RSNote-prototype-1', schema: 1, project }));
const read = (name: string) => JSON.parse(readFileSync(join(cwd, name), 'utf8')).project;

// 和桌面「用自己的录音…」同一条路：根音 60，不带奏法和力度分层。
writeFileSync(join(cwd, '小号.wav'), tone(60));
save('底稿.rsn', song());
cli('samples', 'add', '底稿.rsn', '--track', '1', '--file', '小号.wav', '--root', '60', '--out', '换好.rsn');

const settings: [string, SoundScheme, SoundRoute | undefined, 'base' | 'head'][] = [
  ['允许资源包', 'auto', undefined, 'base'],
  ['音符盒上方要留空', 'no-heads', undefined, 'base'],
  ['每个音都用头颅', 'heads', undefined, 'head'],
  ['按音轨指定 · 没改', 'custom', undefined, 'base'],
  ['按音轨指定 · 自动', 'custom', 'auto', 'base'],
  ['按音轨指定 · 借用方块', 'custom', 'base', 'base'],
  ['按音轨指定 · 头颅', 'custom', 'head', 'head'],
];
for (const [name, scheme, route, actual] of settings)
  test('自己的录音 · ' + name + '：状态、方案、试听和 ZIP 都用录音', async () => {
    const q = read('换好.rsn');
    q.buildSoundScheme = scheme;
    if (route) q.tracks[0].soundRoute = route;
    const id = scheme + '-' + (route ?? '默认');
    save(id + '.rsn', q);
    const own = q.tracks[0].clips[0].ns.map((n: { id: string }) => n.id);
    const [sample] = q.samples;
    const map = trackSounds(q);
    assert.deepEqual(own.map((n: string) => map.byId.get(n)!.route), own.map(() => actual), '方案');
    // 状态：界面和 CLI 同一判定。
    const status = packNeed(q);
    assert.equal(status.label, '需要资源包');
    assert.equal(status.tracks[0]!.needsPack, true);
    if (scheme !== 'heads') assert.equal(status.tracks[1]!.needsPack, false, '伴奏还是游戏原声');
    assert.equal(cli('inspect', id + '.rsn').pack.message, status.message);
    // 真实 ZIP。
    const bundle = cli('build', 'bundle', id + '.rsn', '--out', id + '.zip');
    assert.equal(bundle.pack.status, '需要资源包');
    const files = unzipSync(readFileSync(join(cwd, id + '.zip')));
    assert.ok(files['resources.zip'], '交付包有资源包：' + Object.keys(files));
    assert.match(strFromU8(files['使用说明.txt']), /resources\.zip/);
    const pack = unzipSync(files['resources.zip']);
    const { mapping } = JSON.parse(strFromU8(pack['circuit.json']));
    const mine = mapping.filter((m: { sourceHash?: string }) => m.sourceHash === sample.sha256);
    assert.deepEqual(mine.flatMap((m: any) => m.keys.map((k: any) => k.midi)).sort(), written, '每个音都绑到录音');
    for (const m of mine) {
      const [space, event] = m.event.split(':');
      assert.ok(JSON.parse(strFromU8(pack[`assets/${space}/sounds.json`]))[event], event);
      const ogg = pack['assets/rsnote/sounds/circuit/' + event + '.ogg'];
      for (const { midi: key, clicks } of m.keys)
        near(await heardKey(ogg, actual === 'head' ? 0 : clicks - 12), key, name);
    }
    // 游戏效果试听用同一份录音。
    cli('build', 'listen', id + '.rsn', '--out', id + '.wav');
    near(await heardKey(readFileSync(join(cwd, id + '.wav'))), written[0], '试听');
  });

test('只用游戏原声、或这条轨指定游戏原声：不带资源包，状态也这么说', () => {
  for (const [scheme, route] of [['vanilla', undefined], ['custom', 'vanilla']] as const) {
    const q = read('换好.rsn');
    q.buildSoundScheme = scheme;
    if (route) q.tracks[0].soundRoute = route;
    save(scheme + '-原声.rsn', q);
    assert.equal(packNeed(q).label, '原版可用');
    cli('build', 'bundle', scheme + '-原声.rsn', '--out', scheme + '-原声.zip');
    assert.equal('resources.zip' in unzipSync(readFileSync(join(cwd, scheme + '-原声.zip'))), false);
  }
});

test('旧版设置：状态和 ZIP 里有没有资源包一致', () => {
  for (const buildRange of [undefined, 'vanilla', 'extended', 'heads']) {
    const q = { ...read('换好.rsn'), buildSoundScheme: undefined, buildRange };
    const name = '旧版-' + buildRange;
    save(name + '.rsn', q);
    cli('build', 'bundle', name + '.rsn', '--out', name + '.zip');
    const packed = 'resources.zip' in unzipSync(readFileSync(join(cwd, name + '.zip')));
    assert.equal(packNeed(q).needsPack, packed, name);
    assert.equal(cli('build', 'check', name + '.rsn').pack.needsPack, packed, name + ' CLI');
  }
});

test('没有固定音高的录音：每个音都原速播放，不会变成不响', () => {
  const q = read('换好.rsn');
  q.samples[0].unpitched = true;
  for (const scheme of ['auto', 'heads'] as const) {
    const plan = planSounds({ ...q, buildSoundScheme: scheme });
    assert.deepEqual(plan.issues.filter((i) => i.level === 'error'), []);
    assert.equal(plan.stats!.unassigned, 0);
    assert.ok(plan.events.filter((e) => e.r === 0).every((e) => e.unpitched));
  }
});

test('公共录音：分层的（默认 Meta Piano 这种）和不分层的都进资源包', async () => {
  const layered = [];
  for (const root of written)
    layered.push(await makeSample({ id: 'pling', root, file: root + '.wav', source: 'https://example.com/' + root, license: 'CC0 1.0',
      bytes: tone(root), layer: { articulation: 'natural', velocity: [0, 1], source: 'https://example.com/' + root } }));
  const zones = [];
  for (const root of [60, 72])
    zones.push(await makeSample({ id: 'pling', root, file: root + '.wav', source: 'https://example.com/' + root, license: 'CC0 1.0', bytes: tone(root) }));
  for (const [name, samples] of [['分层', layered], ['不分层', zones]] as const) {
    const q = song({ samples });
    q.tracks[0].i = 1;
    for (const n of q.tracks[0].clips[0].ns) Object.assign(n, { i: 1, k: midi(n.k, n.i) - midi(0, 1) });
    save(name + '.rsn', q);
    assert.equal(packNeed(q as never).label, '需要资源包', name);
    cli('build', 'bundle', name + '.rsn', '--out', name + '.zip');
    const pack = unzipSync(unzipSync(readFileSync(join(cwd, name + '.zip')))['resources.zip']);
    const { mapping } = JSON.parse(strFromU8(pack['circuit.json']));
    assert.deepEqual(mapping.flatMap((m: any) => m.source === 'sample' ? m.keys.map((k: any) => k.midi) : []).sort(), written, name);
  }
});
