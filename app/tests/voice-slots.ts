// Run from app/ with node tests/voice-slots.ts. Keep both user data and legacy
// media outside the real app so the restart has neither cache nor original WAV.
import { launchElectron } from './headless.ts';
import { buildSync } from 'esbuild';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { resolve, join } from 'node:path';
import assert from 'node:assert/strict';
import { unzipSync } from 'fflate';
import { bundledSkills } from '../native/skill-files.ts';
import { compile } from '../scripts/compile.ts';
import { pcm } from '../cli/audio.js';
import { blank, clip, note, track, uid } from '../domain/score.js';
import { voices } from '../domain/catalog.js';
import { slotUsage } from '../domain/voice-slots.ts';
import { serialize } from '../native/storage.js';

mkdirSync('test-output', { recursive: true });
const dir = mkdtempSync(resolve('test-output/voice-slots-'));
console.log(dir);
compile(dir);
writeFileSync(
  join(dir, 'package.json'),
  JSON.stringify({ name: 'rsnote-test', type: 'module', main: 'native/main.js' }),
);
const id = 'iron_xylophone';
const i = voices.findIndex((v) => v.id === id);
const name = '波形<&"';
const vanilla = voices[i].name;
const control = 2;
const project = { ...blank(), name: '合成测试', gameVersion: '26.1.2', revision: uid() };
project.tracks = [i, i, control].map((slot, r) => ({
  ...track('T' + r, slot),
  clips: [clip(0, 30, [note(r * 10, slot, 12)])],
}));
assert.deepEqual(
  slotUsage(
    [
      track('empty', i),
      { ...track('mixed', control), clips: [clip(1, 5, [note(0, i, 12), note(1, control, 12)])] },
    ],
    i,
  ),
  { affected: 2, notes: 1 },
);
const legacy = join(dir, 'legacy.rsn');
const saved = join(dir, 'saved.rsn');
const separate = join(dir, 'separate.rsn');
writeFileSync(
  separate,
  serialize({
    format: 'RSNote-prototype-1',
    project: { ...project, id: uid(), name: '对照工程' },
    view: { writing: true },
  }),
);
writeFileSync(
  legacy,
  serialize({ format: 'RSNote-prototype-1', project, view: { writing: true, z: 18 } }),
);
const wav = pcm(
  Float32Array.from({ length: 16000 }, (_, j) => 0.5 * Math.sin(j / 8)),
  32000,
);
const errors: string[] = [];
async function session(reopen: boolean) {
  const profile = join(dir, reopen ? 'offline' : 'edit');
  mkdirSync(profile);
  const real = process.env.RSNOTE_TEST_VERSIONS;
  if (!reopen && real) {
    mkdirSync(join(profile, 'versions'));
    copyFileSync(join(real, '26.1.2.json'), join(profile, 'versions', '26.1.2.json'));
  }
  writeFileSync(
    join(profile, 'preferences.json'),
    JSON.stringify({ auto: false, directory: profile, railWidth: 340 }),
  );
  const app = await launchElectron({ source: dir, profile });
  try {
    assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile);
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, saved);
    const p = await app.firstWindow();
    p.setDefaultTimeout(8000);
    await p.context().setOffline(true);
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('dialog', async (d) => {
      errors.push(d.message());
      await d.dismiss();
    });
    await p.setViewportSize({ width: 1360, height: 850 });
    const click = (a: string) => p.click('[data-a="' + a + '"]');
    const close = () => p.keyboard.press('Escape');
    const shot = (file: string) => p.screenshot({ path: join(dir, file + '.png') });
    const brush = p.locator('.brushVoice');
    const waitName = async (value: string) =>
      p.waitForFunction((n) => document.querySelector('.brushVoice')?.textContent === n, value);
    await p.setInputFiles('#file', reopen ? saved : legacy);
    await waitName(reopen ? name : vanilla);
    await p.evaluate(async () => {
      const path = './audio.js',
        sessionPath = './session.js';
      const audio = await import(path);
      const { state } = await import(sessionPath);
      const starts: number[] = [];
      const original = AudioBufferSourceNode.prototype.start;
      const fingerprint = (b: AudioBuffer) => {
        let hash = 0;
        for (const sample of b.getChannelData(0))
          hash = (Math.imul(hash, 31) + Math.round(sample * 32768)) | 0;
        return hash;
      };
      AudioBufferSourceNode.prototype.start = function (...args) {
        starts.push(fingerprint(this.buffer));
        return original.apply(this, args);
      };
      Object.assign(window, { audio, state, starts, fingerprint });
    });
    const banks = () =>
      p.evaluate(
        async ([i, c]) => {
          const { audio, fingerprint } = window as any;
          const buffers = await audio.bank;
          return [fingerprint(buffers[i]), fingerprint(buffers[c])];
        },
        [i, control],
      );
    const clear = () =>
      p.evaluate(() => {
        (window as any).starts.length = 0;
      });
    const started = async (n: number) => {
      await p.waitForFunction((n) => (window as any).starts.length >= n, n);
      return p.evaluate(() => (window as any).starts.slice());
    };
    const tracks = () => p.evaluate(() => (window as any).state.p.tracks);
    const manage = async () => {
      await click('brush');
      await p.click('dialog [data-a=samples]');
      await p.waitForSelector('#samples');
    };
    const first = await banks();
    if (reopen) {
      await click('menu:4');
      await p.click('#popup [data-a=samples]');
      assert.equal(await p.getAttribute('#samples nav .on', 'data-slot'), id);
      await close();
      await click('menu:2');
      await click('triggers');
      assert.ok((await p.innerText('#hit-list')).includes(name));
      await close();
    }
    if (!reopen) {
      await manage();
      assert.match(await p.innerText('#sample-usage'), /2 条轨道.*2 个音符/);
      await p.click('#sample-detail .disclosure-toggle');
      await p.fill('#sample-name', name);
      await p.setInputFiles('#sample-input', {
        name: 'sine.wav',
        mimeType: 'audio/wav',
        buffer: wav,
      });
      await p.waitForSelector('[data-op=reset]');
      await shot('sample');
      await p.click('[data-op=preview]');
      assert.deepEqual(await started(1), [(await banks())[0]]);
      await close();
      await waitName(name);
      assert.deepEqual(await tracks(), project.tracks);
      const custom = await banks();
      assert.notEqual(custom[0], first[0]);
      assert.equal(custom[1], first[1]);
      await click('undo');
      await waitName(vanilla);
      assert.deepEqual(await banks(), first);
      await click('redo');
      await waitName(name);
      assert.deepEqual(await banks(), custom);
      await manage();
      await p.click('[data-op=reset]');
      await p.waitForSelector('[data-op=reset]', { state: 'detached' });
      await close();
      assert.deepEqual(await banks(), first);
      await click('undo');
      await waitName(name);
      assert.deepEqual(await banks(), custom);
      await p.keyboard.press('Control+Shift+s');
      await p.waitForFunction(() =>
        document.querySelector('#session').textContent.includes('已保存'),
      );
      const doc = JSON.parse(readFileSync(saved, 'utf8'));
      assert.deepEqual(doc.project.tracks, project.tracks);
      assert.deepEqual(
        doc.project.samples.map((s) => s.id),
        [id],
      );
      assert.deepEqual(Buffer.from(doc.project.samples[0].original, 'base64'), wav);
      writeFileSync(join(dir, 'bank.json'), JSON.stringify(custom));
      console.log({ first, custom });
    }
    const [sample, other] = await banks();
    assert.equal(sample, JSON.parse(readFileSync(join(dir, 'bank.json'), 'utf8'))[0]);
    assert.equal(await brush.innerText(), name);
    assert.equal(await p.locator('#grid [data-n]').first().getAttribute('data-voice-name'), name);
    for (const r of [0, 1, 2])
      assert.ok(
        (await p.innerText('#trackList [data-r="' + r + '"] .voice')).includes(
          r === 2 ? voices[control].name : name,
        ),
      );
    await shot(reopen ? 'reopen' : 'applied');
    await clear();
    await click('hear:12');
    assert.deepEqual(await started(1), [sample]);
    await clear();
    await click('play');
    const playback = await started(3);
    await click('play');
    assert.deepEqual(playback, [sample, sample, other]);
    console.log({ reopen, playback });
    if (reopen) {
      await click('brush');
      assert.ok((await p.innerText('[data-voice="' + i + '"]')).includes(name));
      await clear();
      await p.click('[data-preview="' + i + '"]');
      assert.deepEqual(await started(1), [sample]);
      await close();
      await p.locator('[data-a^="groupplus:"]').first().click();
      await p.click('#popup [data-a^="inGroup:"]');
      assert.ok((await p.innerText('[data-sound="' + i + '"]')).includes(name));
      await p.click('[data-sound="' + i + '"]');
      await p.click('dialog button[type=submit]');
      await clear();
      await p.locator('#grid').click({ position: { x: 88, y: 60 } });
      assert.deepEqual(await started(1), [sample]);
      assert.equal((await tracks())[3].clips[0].ns[0].i, i);
      await click('brush');
      await p.click('[data-voice="' + control + '"]');
      assert.deepEqual((await tracks()).slice(0, 3), project.tracks);
      assert.equal((await tracks())[3].clips[0].ns[0].i, control);
      assert.equal((await banks())[0], sample);
      await click('menu:0');
      await click('home');
      await p.waitForSelector('#home');
      await p.setInputFiles('#file', separate);
      await waitName(vanilla);
      assert.notEqual((await banks())[0], sample);
      await clear();
      await click('hear:12');
      assert.deepEqual(await started(1), [(await banks())[0]]);
      await shot('control');
    }
    assert.deepEqual(errors, []);
  } finally {
    await app.close();
  }
}
await session(false);
await session(true);
const cli = join(dir, 'cli.cjs');
buildSync({
  entryPoints: ['cli/main.js'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  define: { RSNOTE_SKILLS: JSON.stringify(bundledSkills('.')) },
  outfile: cli,
});
const run = (...args: string[]) =>
  execFileSync(process.execPath, [cli, ...args], {
    windowsHide: true,
    encoding: 'utf8',
    env: { ...process.env, HOME: dir, USERPROFILE: dir, RSNOTE_PROFILE: join(dir, 'cli-profile') },
  });
run('doctor', '--json');
run('--help');
const original = join(dir, 'original.wav');
run('samples', 'original', saved, '--voice', id, '--out', original);
assert.deepEqual(readFileSync(original), wav);
const fromCli = join(dir, 'cli.rsn');
run('samples', 'add', legacy, '--voice', id, '--file', original, '--out', fromCli);
assert.deepEqual(
  JSON.parse(run('samples', 'list', fromCli)).map((s) => s.id),
  [id],
);
const cleared = join(dir, 'reset.rsn');
run('samples', 'remove', fromCli, '--voice', id, '--out', cleared);
assert.deepEqual(JSON.parse(run('samples', 'list', cleared)), []);
const pack = join(dir, 'sample.zip');
run('samples', 'pack', saved, '--out', pack);
const files = unzipSync(readFileSync(pack));
const events = JSON.parse(Buffer.from(files['assets/minecraft/sounds.json']).toString());
assert.deepEqual(events, {
  ['block.note_block.' + id]: { replace: true, sounds: ['rsnote/' + id] },
});
assert.deepEqual(
  Buffer.from(files['assets/minecraft/sounds/rsnote/' + id + '.ogg']),
  Buffer.from(JSON.parse(readFileSync(saved, 'utf8')).project.samples[0].ogg, 'base64'),
);
for (const file of [legacy, saved]) {
  for (const ext of ['wav', 'mid', 'nbs']) run('export', file, '--out', file + '.' + ext);
}
const custom = readFileSync(saved + '.wav'),
  before = readFileSync(legacy + '.wav');
const part = (b: Buffer, r: number) => b.subarray(44 + 64000 * r, 44 + 64000 * r + 24000);
assert.deepEqual(part(custom, 0), part(custom, 1));
assert.notDeepEqual(part(custom, 0), part(before, 0));
assert.deepEqual(part(custom, 2), part(before, 2));
for (const ext of ['mid', 'nbs'])
  assert.deepEqual(readFileSync(saved + '.' + ext), readFileSync(legacy + '.' + ext));
console.log('CLI WAV / MIDI / NBS / ZIP OK', events);
