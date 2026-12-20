// 「整轨换音色」里一步换成录音，和「显示建造细节」记进用户设置。
// 隐藏离屏静音 Electron、临时配置、合成工程和合成录音。用法：在 app 下 npm run compile 后 node tests/recorded-voice-ui.ts
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { launchElectron } from './headless.ts';
import { pcm } from '../cli/audio.js';
import { blank, clip, note, track, uid } from '../domain/score.js';
import { midi } from '../domain/pitch.ts';
import { serialize } from '../native/storage.js';

mkdirSync('test-output', { recursive: true });
const dir = mkdtempSync(resolve('test-output/recorded-voice-'));
console.log('Evidence: ' + dir);
const profile = join(dir, 'profile');
mkdirSync(profile);
writeFileSync(join(profile, 'preferences.json'), JSON.stringify({ directory: dir, auto: false }));
// 两条轨共用竖琴：给第一轨换录音时，不能改到第二轨的声音。
const project = { ...blank(), name: '换录音', gameVersion: '1.21.11', revision: uid(), buildSoundScheme: 'auto' };
project.tracks = [
  { ...track('竖琴', 0), clips: [clip(0, 40, [note(0, 0, 6), note(10, 0, 18)])] },
  { ...track('伴奏', 0), clips: [clip(0, 40, [note(0, 0, 2)])] },
];
const file = join(dir, '换录音.rsn');
writeFileSync(file, serialize({ format: 'RSNote-prototype-1', project, view: { z: 16, writing: true } }));
const tone = Float32Array.from({ length: 4800 }, (_, j) => Math.sin((j / 24000) * 2 * Math.PI * 262) * 0.4);
const wav = join(dir, '小号.wav');
writeFileSync(wav, pcm(tone, 24000));

const app = await launchElectron({ profile });
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', async (d) => { errors.push(d.message()); await d.dismiss(); });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.context().setOffline(true);
  await page.locator('#entries [data-a=open]').waitFor();
  await page.setInputFiles('#file', file);
  await page.waitForSelector('#grid');
  const song = () => page.evaluate(async () => {
    const path = './session.js';
    return (await import(path)).state.p;
  });
  const pitches = (q: typeof project, r: number) => q.tracks[r].clips[0].ns.map((n) => midi(n.k, n.i));
  const before = pitches(project, 0);

  await page.click('[data-a=brush]');
  await page.locator('#brush-menu .recorded-voices').waitFor();
  assert.ok(await page.locator('#recorded-voice option').count() > 10);
  assert.equal(await page.locator('#recorded-voice').inputValue(), 'recorded-meta-piano', '默认推荐 Meta 钢琴');
  // Electron 的 Chromium 直接解 Ogg Opus，试听和离线渲染不经 Node 解码器。
  const opusBytes = [...readFileSync(resolve('tests/audio-fixtures/tone.opus.fixture'))];
  const decoded = await page.evaluate(async (bytes) => {
    const buffer = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(Uint8Array.from(bytes).buffer);
    return { rate: buffer.sampleRate, length: buffer.length, peak: Math.max(...buffer.getChannelData(0).map(Math.abs)) };
  }, opusBytes);
  assert.equal(decoded.rate, 48000);
  assert.ok(Math.abs(decoded.length - 7200) <= 1, 'Opus 时长 ' + decoded.length);
  assert.ok(decoded.peak > 0.05);
  assert.equal(await page.locator('.dfoot [data-a=samples]').innerText(), '录音详情…');
  await page.locator('#brush-menu .recorded-voices').scrollIntoViewIfNeeded();
  await page.locator('dialog[open]').screenshot({ path: join(dir, '选音色-录音乐器.png') });
  await page.setInputFiles('#recorded-file', wav);
  await page.locator('dialog').waitFor({ state: 'hidden' });
  let q = await song();
  assert.notEqual(q.tracks[0].i, 0, '第一轨移到了别的乐器位');
  assert.equal(q.tracks[1].i, 0, '第二轨还是竖琴');
  assert.deepEqual(pitches(q, 0), before, '音高不变');
  assert.equal(q.samples.length, 1);
  assert.equal(q.samples[0].name, '小号');
  assert.ok(!q.samples.some((s: { id: string }) => s.id === 'harp'));
  assert.match(await page.innerText('#trackList [data-r="0"] .voice'), /小号/);
  await page.screenshot({ path: join(dir, '换成录音后.png') });
  await page.keyboard.press('Control+z');
  q = await song();
  assert.equal(q.tracks[0].i, 0);
  assert.equal(q.samples?.length ?? 0, 0, '一次撤销回到原样');

  // 自己的 Opus 录音同样一步换上，资源包用单声道 Ogg Vorbis。
  const own = join(dir, '钟声.opus');
  writeFileSync(own, readFileSync(resolve('tests/audio-fixtures/tone.opus.fixture')));
  await page.click('[data-a=brush]');
  await page.locator('#brush-menu .recorded-voices').waitFor();
  await page.setInputFiles('#recorded-file', own);
  await page.locator('dialog').waitFor({ state: 'hidden' });
  q = await song();
  assert.equal(q.samples.length, 1);
  assert.equal(q.samples[0].file, '钟声.opus');
  assert.equal(Buffer.from(q.samples[0].ogg, 'base64').toString('ascii', 29, 35), 'vorbis');
  assert.deepEqual(pitches(q, 0), before, '音高不变');
  await page.keyboard.press('Control+z');
  assert.equal((await song()).samples?.length ?? 0, 0);

  // 建造细节默认显示。关掉后记进用户设置，不写进工程。
  await page.locator('#trackList .base-list').first().waitFor();
  await page.click('[data-a="menu:2"]');
  await page.click('#popup [data-a=builddetails]');
  await page.locator('#trackList .base-list').first().waitFor({ state: 'detached' });
  assert.equal(JSON.parse(readFileSync(join(profile, 'preferences.json'), 'utf8')).buildDetails, false);
  assert.equal('buildDetails' in ((await song()) as object), false);

  // 试听按钮的三角是公共 SVG 图标，不是字符。
  await page.click('#transport [data-a=playback-plan]');
  await page.locator('#playback-source svg').waitFor();
  assert.doesNotMatch(await page.innerText('#playback-audition'), /[▶►▷]/);
  await page.keyboard.press('Escape');
  assert.deepEqual(errors, []);
} finally {
  await app.close();
}

// 重开后设置还在。
const again = await launchElectron({ profile });
try {
  const page = await again.firstWindow();
  page.setDefaultTimeout(8000);
  await page.locator('#entries [data-a=open]').waitFor();
  await page.setInputFiles('#file', file);
  await page.locator('#trackList .voice').first().waitFor();
  assert.equal(await page.locator('#trackList .base-list').count(), 0, '存过的「收起」重开后照旧');
  console.log('recorded voice ui ok');
} finally {
  await again.close();
}
