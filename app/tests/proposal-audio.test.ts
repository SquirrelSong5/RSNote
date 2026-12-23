// Paired before/after WAVs share one gain reference. Headless CLI on temporary
// files; set RSNOTE_PROPOSAL_EVIDENCE to an absolute folder to keep the pairs
// and a per-segment report.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { sketch } from './legacy.js';
import { uid } from '../domain/score.js';

const frameRate = 32000,
  perTick = 3200;
function samples(file: string) {
  const b = readFileSync(file);
  assert.equal(b.toString('ascii', 0, 4), 'RIFF');
  assert.equal(b.readUInt32LE(24), frameRate);
  const n = b.readUInt32LE(40) / 2,
    out = new Int16Array(n);
  for (let j = 0; j < n; j++) out[j] = b.readInt16LE(44 + j * 2);
  return out;
}
const db = (x: number) => (x > 0 ? Math.round(200 * Math.log10(x / 32767)) / 10 : -Infinity);
// One row per segment of `step` ticks: peak and RMS in dBFS, and whether the
// two sides are sample-identical there.
function segments(a: Int16Array, b: Int16Array, start: number, step: number) {
  assert.equal(a.length, b.length);
  const rows = [];
  for (let f = 0; f < a.length; f += step * perTick) {
    const e = Math.min(a.length, f + step * perTick);
    let pa = 0, pb = 0, sa = 0, sb = 0, same = true;
    for (let j = f; j < e; j++) {
      pa = Math.max(pa, Math.abs(a[j]));
      pb = Math.max(pb, Math.abs(b[j]));
      sa += a[j] * a[j];
      sb += b[j] * b[j];
      if (a[j] !== b[j]) same = false;
    }
    rows.push({
      ticks: [start + f / perTick, start + e / perTick],
      before: { peak: db(pa), rms: db(Math.sqrt(sa / (e - f))) },
      after: { peak: db(pb), rms: db(Math.sqrt(sb / (e - f))) },
      identical: same,
    });
  }
  return rows;
}
const maxAbs = (a: Int16Array) => a.reduce((m, x) => Math.max(m, Math.abs(x)), 0);

test('proposal WAV pairs share one gain: velocity, clipping, one-side and full silence, unchanged passages', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'rsnote-proposal-audio-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const env: any = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    APPDATA: home,
    RSNOTE_PROFILE: join(home, 'profile'),
    RSNOTE_AUDIO_SINK: home,
  };
  const main = resolve('cli/main.js');
  const commands: string[] = [];
  function call(args: string[], fail = false) {
    commands.push('rsnote ' + args.join(' '));
    const r = spawnSync(process.execPath, [main, ...args, '--json'], { windowsHide: true, cwd: home, env, encoding: 'utf8' });
    assert.equal(r.status, fail ? 1 : 0, r.stderr || r.stdout);
    return JSON.parse(fail ? r.stderr : r.stdout);
  }
  // Velocity is audible only when a resource pack plays the notes.
  const demo = JSON.parse(readFileSync(resolve('../docs/examples/proposal/demo.rsn.json'), 'utf8'));
  Object.assign(demo.project, { gameVersion: '1.21.11', buildSoundScheme: 'heads' });
  writeFileSync(join(home, 'demo.rsn'), JSON.stringify(demo));
  const loud: any = { ...sketch(), revision: uid() };
  for (const tr of loud.tracks) for (const c of tr.clips) for (const n of c.ns) n.a = 1;
  writeFileSync(join(home, 'loud.rsn'), JSON.stringify({ format: 'RSNote-prototype-1', project: loud }));
  const report: Record<string, unknown> = {};
  function pair(name: string, file: string, ops: unknown[], range: [number, number], extra: string[] = []) {
    writeFileSync(join(home, name + '.json'), JSON.stringify(ops));
    call(['propose', file, '--ops', name + '.json', '--start', String(range[0]), '--end', String(range[1]), '--out', name + '.rsnp']);
    const before = call(['export', file, '--proposal', name + '.rsnp', '--side', 'before', ...extra, '--out', name + '-before.wav']);
    const after = call(['export', file, '--proposal', name + '.rsnp', '--side', 'after', ...extra, '--out', name + '-after.wav']);
    assert.deepEqual([before.start, before.end], [after.start, after.end], 'same window');
    assert.deepEqual(before.gain, after.gain, 'same gain reference on both sides');
    const a = samples(join(home, name + '-before.wav')),
      b = samples(join(home, name + '-after.wav'));
    assert.equal(a.length, b.length, 'same length');
    assert.equal(a.length, (before.end - before.start + 20) * perTick);
    const rows = segments(a, b, before.start, 2);
    report[name] = { window: [before.start, before.end], gain: before.gain, segments: rows };
    return { a, b, gain: before.gain, rows, start: before.start };
  }

  // Velocity only: notes at 8 and 12 on track 1 drop to a = 0.2. Before tick 8
  // nothing differs, so those samples must be identical, not re-levelled.
  const vel = pair('velocity', 'demo.rsn', [{ op: 'note.set', track: 1, start: 8, end: 16, a: 0.2 }], [8, 16], ['--start', '0', '--end', '24']);
  assert.equal(vel.gain.reference, 1, 'quiet material is not boosted');
  for (const r of vel.rows.filter((r) => r.ticks[1] <= 8)) assert.ok(r.identical, 'unchanged passage identical ' + r.ticks);
  const changed = vel.rows.filter((r) => r.ticks[0] >= 8 && r.ticks[1] <= 16);
  assert.ok(changed.some((r) => !r.identical));
  assert.ok(changed.every((r) => r.after.rms <= r.before.rms), 'velocity drop is audible as lower level');

  // Loud mix that overloads: both sides scaled by one reference, no clipping,
  // and the quieter side keeps its lower peak instead of being raised.
  const hot = pair('clipping', 'loud.rsn', [{ op: 'note.set', track: 1, start: 0, end: 30, transpose: 12 }, { op: 'note.add', track: 2, t: 12, midi: 72, a: 1 }], [0, 30]);
  assert.ok(hot.gain.reference > 1, 'test material overloads');
  assert.equal(hot.gain.reference, Math.max(hot.gain.peakBefore, hot.gain.peakAfter));
  const [ma, mb] = [maxAbs(hot.a), maxAbs(hot.b)];
  assert.ok(ma <= 32766 && mb <= 32766, 'no clipping');
  for (const [m, peak] of [[ma, hot.gain.peakBefore], [mb, hot.gain.peakAfter]])
    assert.ok(Math.abs(m - (32766 * peak) / hot.gain.reference) <= 1, 'level follows the shared reference');

  // One side silent: everything in the window deleted.
  const gone = pair('one-side-silent', 'demo.rsn', [1, 2, 3].map((track) => ({ op: 'note.delete', track, start: 0, end: 24 })), [0, 24]);
  assert.equal(maxAbs(gone.b), 0);
  assert.ok(maxAbs(gone.a) > 0);
  assert.equal(gone.gain.peakAfter, 0);

  // Both sides silent: listening to a track and span the proposal leaves empty.
  const quiet = pair('both-silent', 'demo.rsn', [{ op: 'note.set', track: 1, start: 8, end: 16, a: 0.2 }], [8, 16], ['--track', '3', '--start', '2', '--end', '6']);
  assert.equal(maxAbs(quiet.a) + maxAbs(quiet.b), 0);
  assert.equal(quiet.gain.reference, 1);

  // Play uses the same shared reference.
  const played = call(['play', 'loud.rsn', '--proposal', 'clipping.rsnp', '--side', 'before']);
  assert.deepEqual(played.gain, hot.gain);
  assert.deepEqual(samples(join(home, 'rsnote-play.wav')), hot.a);

  const keep = process.env.RSNOTE_PROPOSAL_EVIDENCE;
  if (keep) {
    mkdirSync(keep, { recursive: true });
    for (const name of Object.keys(report))
      for (const s of ['before', 'after']) copyFileSync(join(home, name + '-' + s + '.wav'), join(keep, name + '-' + s + '.wav'));
    writeFileSync(join(keep, 'report.json'), JSON.stringify({ commands, report }, null, 2));
  }
});
