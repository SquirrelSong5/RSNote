import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blank, uid } from '../domain/score.js';
import { wave } from '../domain/adapt-audio.ts';
import { separate } from '../domain/stems.ts';
import { run } from '../cli/stems.ts';

const sampleRate = 16000;
const tone = (hz: number) =>
  Float32Array.from(
    { length: sampleRate },
    (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / sampleRate),
  );
const power = (x: Float32Array) => x.reduce((s, v) => s + v * v, 0) / x.length;

test('低中高频选择性、声部可重构、保留输入', async () => {
  for (const [key, hz] of [
    ['bass', 65],
    ['melody', 440],
    ['treble', 6500],
  ] as const) {
    const data = tone(hz);
    const parts = await separate({ data, sampleRate }, 0, 0, 10);
    assert.deepEqual(data, tone(hz));
    assert.ok(power(parts[key]) > 0.9 * power(data));
    for (let i = 0; i < data.length; i++)
      assert.ok(
        Math.abs(data[i] - parts.bass[i] - parts.melody[i] - parts.drums[i] - parts.treble[i]) <
          1e-6,
      );
  }
});

test('瞬态响应、立体声抵消、偏移和取消', async () => {
  const data = tone(800);
  data.fill(0, 0, 8000);
  const parts = await separate({ data, sampleRate }, 2, 0, 12);
  assert.equal(parts.offset, 2);
  assert.ok(power(parts.drums.slice(8000, 8450)) > 0.02);
  assert.ok(power(parts.drums.slice(12000)) < 0.001);
  const inv = await separate({ data, right: data.map((x) => -x), sampleRate }, -1, 0, 10);
  assert.equal(inv.original.length, 14400);
  assert.equal(power(inv.melody), 0);
  await assert.rejects(separate({ data, sampleRate }, 10, 0, 10), /交集/);
  await assert.rejects(
    separate({ data, sampleRate }, 0, 0, 10, async () => {
      throw Error('取消');
    }),
    /取消/,
  );
});

test('窗口边界脉冲、静音、片段长度上限', async () => {
  const data = new Float32Array(sampleRate);
  data[8000] = 1;
  const parts = await separate({ data, sampleRate }, 0, 0, 10);
  assert.ok(parts.drums[8000] > 0.85);
  assert.equal(power(parts.drums.slice(0, 7900)), 0);
  await assert.rejects(
    separate({ data: new Float32Array(8000 * 301), sampleRate: 8000 }, 0, 0, 3010),
    /过长/,
  );
});

test('CLI 工程对齐、候选、单声道 WAV、原件不动、拒绝覆盖和非法选项', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-stems-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const input = join(dir, '原曲.rsn'),
    out = join(dir, '声 部.wav');
  const ref = {
    name: 'A',
    data: Buffer.from(wave({ data: tone(440), sampleRate })).toString('base64'),
  };
  const doc = JSON.stringify({
    format: 'RSNote-prototype-1',
    project: { ...blank(), revision: uid(), shift: 3, ref },
  });
  writeFileSync(input, doc);
  const args = [input, '--stem', 'melody', '--start', '1', '--end', '8', '--out', out, '--analyze'];
  const result = await run(args);
  assert.ok(typeof result !== 'string');
  assert.equal(result.start, 3);
  assert.ok(result.analysis.notes.some((n) => n.midi === 69 && n.t >= 3));
  const buf = readFileSync(out);
  assert.equal(buf.toString('ascii', 0, 4), 'RIFF');
  assert.equal(buf.readUInt16LE(22), 1);
  assert.equal(buf.readUInt32LE(24), sampleRate);
  assert.equal(buf.length, 44 + sampleRate);
  const direct = await run([out, '--stem', 'original', '--analyze']);
  assert.ok(typeof direct !== 'string' && direct.start === 0 && direct.seconds === 0.5);
  await assert.rejects(run(args), /EEXIST/);
  assert.deepEqual(readFileSync(out), buf);
  assert.equal(readFileSync(input, 'utf8'), doc);
  await assert.rejects(run([...args, '--stem', 'bass']), /重复/);
  await assert.rejects(run([out, '--stem', 'bass', '--start', '-1', '--analyze']), /时间刻/);
  assert.match(String(await run(['--help'])), /stems/);
});
