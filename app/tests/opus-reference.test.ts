import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSync } from 'esbuild';
import { decode } from '../cli/audio.js';
import { audioFormat } from '../domain/audio-format.ts';

// Ogg Opus 原曲：2 秒立体声，前 1 秒静音，之后 440/660 Hz。由 FFmpeg libopus 生成。
const fixture = join(import.meta.dirname, 'audio-fixtures', 'song.opus.fixture');

/** 第一个超过阈值的采样位置，单位秒。 */
function onset(data: Float32Array, rate: number) {
  const i = data.findIndex((x) => Math.abs(x) > 0.05);
  return i / rate;
}

test('Ogg Opus 原曲：导入、偏移对齐、原曲混音导出和声部分离', async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'rsnote opus-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const cli = join(cwd, 'main.cjs');
  buildSync({
    entryPoints: [join(import.meta.dirname, '../cli/main.js')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    loader: { '.md': 'text' },
    outfile: cli,
    logLevel: 'silent',
  });
  const call = (args: string[]) => {
    const result = spawnSync(process.execPath, [cli, ...args, '--json'], {
      windowsHide: true,
      cwd,
      env: { ...process.env, RSNOTE_PROFILE: join(cwd, 'profile') },
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return JSON.parse(result.stdout);
  };
  copyFileSync(fixture, join(cwd, '原 曲.opus'));
  const source = readFileSync(fixture);
  assert.equal(audioFormat(source), 'opus');

  // 原曲单独导入；--shift 正值推迟原曲。
  call(['import', '原 曲.opus', '--shift', '5', '--game', '26.1.2', '--out', '原曲.rsn']);
  const project = call(['inspect', '原曲.rsn', '--full']).project;
  assert.equal(project.ref.name, '原 曲.opus');
  assert.equal(project.shift, 5);
  // 小于 12 MiB 的原曲原样保存，不转码。
  assert.equal(Buffer.from(project.ref.data, 'base64').equals(source), true);

  // MIDI 加 --audio .opus 也接受。
  call(['new', '--game', '26.1.2', '--out', '空.rsn']);
  call(['import', '原 曲.opus', '--into', '空.rsn', '--out', '换原曲.rsn']);
  assert.equal(call(['inspect', '换原曲.rsn']).reference, '原 曲.opus');

  // 导出原曲混音：偏移 5 刻 = 0.5 秒，起音应在 1.5 秒附近。
  call(['export', '原曲.rsn', '--mix', 'ref', '--out', '原曲.wav']);
  const wav = await decode(readFileSync(join(cwd, '原曲.wav')));
  const at = onset(wav.data, wav.sampleRate);
  assert.ok(Math.abs(at - 1.5) < 0.05, '起音位置 ' + at);
  assert.ok(wav.data.length / wav.sampleRate >= 2.4, '导出时长覆盖偏移后的原曲');

  // 声部分离直接读 .opus。
  call(['stems', '原 曲.opus', '--start', '0', '--end', '20', '--stem', 'original', '--out', '对照.wav']);
  const stem = await decode(readFileSync(join(cwd, '对照.wav')));
  assert.ok(Math.abs(onset(stem.data, stem.sampleRate) - 1) < 0.05);
});
