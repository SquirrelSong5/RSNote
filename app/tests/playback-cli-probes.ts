import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { pcm } from '../cli/audio.js';
import { hash } from '../native/storage.js';
import { threeRouteProject } from './playback-circuit-fixture.ts';

export function probePlaybackCli(run: (args: string[], fail?: RegExp) => any, home: string) {
  const src = 'playback.rsn';
  const project = threeRouteProject();
  const tracks = project.tracks.map((track) => ({
    ...track,
    extraTrack: true,
    clips: track.clips.map((clip) => ({
      ...clip, ns: clip.ns.map((note) => ({ ...note, extraNote: { tag: note.t } })),
    })),
  }));
  const input = {
    format: 'RSNote-prototype-1',
    project: { ...project, tracks, extraProject: { publishedBy: 'fixture' } },
    view: { cursor: 2, extraView: 7 },
    extraDocument: [1, 2],
  };
  const raw = JSON.stringify(input);
  const write = (file: string, data: string | Uint8Array) => writeFileSync(join(home, file), data);
  const read = (file: string) => readFileSync(join(home, file));
  const json = (file: string) => JSON.parse(read(file).toString('utf8'));
  const build = (command: string, path: string, ...options: string[]) => run(['build', command, path, ...options]);
  write(src, raw);
  const info = build('sound', src);
  assert.deepEqual(info.stats, { vanilla: 15, bases: 2, heads: 1, unassigned: 0 });
  assert.equal(info.stored.scheme, 'auto');
  const events = info.sounds.events;
  assert.equal(events.find((ev) => ev.t === 16).event, 'block.note_block.flute');
  assert.equal(events.find((ev) => ev.t === 18).event, 'note.harp.121');
  const [low, next] = run(['inspect', src, '--track', '1', '--start', '16']).notes;

  build('plan', src, '--out', 'playback.json');
  assert.deepEqual(build('plan', 'playback.json').sounds, info.sounds);
  build('bundle', src, '--out', 'playback.zip');
  const zip = unzipSync(read('playback.zip'));
  const resources = unzipSync(zip['resources.zip']);
  const sounds = (file: string) => JSON.parse(strFromU8(resources[file]));
  assert.deepEqual(Object.keys(sounds('assets/minecraft/sounds.json')), ['block.note_block.flute']);
  assert.deepEqual(Object.keys(sounds('assets/rsnote/sounds.json')), ['note.harp.121']);
  write('playback-delivered.nbt', zip['structure.nbt']);
  const structure = run(['structure', 'inspect', 'playback-delivered.nbt']).structure;
  const heads = structure.blocks.filter((block) => block.id === 'minecraft:player_head');
  assert.equal(heads.length, 1);
  assert.equal(heads[0].nbt.value.note_block_sound.value, 'rsnote:note.harp.121');
  build('pack', src, '--out', 'playback-pack.zip');
  const standalone = unzipSync(read('playback-pack.zip'));
  const mappingOf = (pack: Record<string, Uint8Array>) =>
    JSON.parse(strFromU8(pack['circuit.json'])).mapping.map(({ sha256, ...entry }) => {
      const event = entry.event.split(':')[1];
      assert.equal(hash(pack['assets/rsnote/sounds/circuit/' + event + '.ogg']), sha256);
      return entry;
    });
  assert.deepEqual(mappingOf(standalone), mappingOf(resources));
  assert.equal(build('diagnose', src, '--sound-scheme', 'no-heads').valid, false);
  assert.equal(build('diagnose', src, '--sound-scheme', 'vanilla').valid, false);
  build('bundle', src, '--sound-scheme', 'vanilla', '--end', '16', '--out', 'playback-vanilla.zip');
  assert.equal(unzipSync(read('playback-vanilla.zip'))['resources.zip'], undefined);
  assert.equal(build('sound', src, '--sound-scheme', 'heads').stats.heads, 18);
  assert.equal(build('sound', src, '--range', 'heads').soundScheme, null);
  const conflict = run(['build', 'plan', src, '--sound-scheme', 'auto', '--range', 'vanilla'], /互斥/);
  assert.equal(conflict.code, 'sound-conflict');
  const failed = run(['build', 'bundle', src, '--sound-scheme', 'no-heads', '--out', 'playback-fail.zip'], /build diagnose/);
  assert.ok(failed.issues.some((issue) => issue.level === 'error' && issue.noteId && issue.fix));

  build('configure', src, '--sound-scheme', 'custom', '--track', '1', '--sound-route', 'head',
    '--revision', project.revision, '--out', 'playback-track.rsn');
  const custom = json('playback-track.rsn');
  assert.deepEqual(custom.extraDocument, input.extraDocument);
  assert.deepEqual(custom.view, input.view);
  assert.deepEqual(custom.project.extraProject, input.project.extraProject);
  assert.equal(custom.project.tracks[0].extraTrack, true);
  assert.deepEqual(custom.project.tracks[0].clips, tracks[0].clips);
  build('configure', 'playback-track.rsn', '--notes', low.id + ',' + next.id, '--sound-route', 'auto',
    '--out', 'playback-notes.rsn');
  assert.equal(build('sound', 'playback-notes.rsn').stored.tracks[0].notes.length, 2);
  const event = (p) => p.sounds.events.find((e) => e.noteId === low.id);
  assert.equal(event(build('sound', 'playback-notes.rsn')).routeSource, 'note');
  const forcedBase = build('sound', 'playback-track.rsn', '--track', '1', '--notes', low.id, '--sound-route', 'base');
  assert.equal(event(forcedBase).route, 'base');
  assert.equal(event(forcedBase).routeSource, 'note');
  assert.equal(event(build('sound', 'playback-notes.rsn', '--notes', low.id, '--sound-route', 'clear')).routeSource, 'track');
  build('configure', 'playback-notes.rsn', '--notes', low.id, '--sound-route', 'clear', '--out', 'playback-inherit.rsn');
  assert.equal(event(build('sound', 'playback-inherit.rsn')).routeSource, 'track');
  build('configure', 'playback-inherit.rsn', '--track', '1', '--sound-route', 'clear', '--out', 'playback-clear.rsn');
  assert.equal(event(build('sound', 'playback-clear.rsn')).routeSource, 'project');
  build('configure', 'playback-inherit.rsn', '--sound-scheme', 'legacy', '--out', 'playback-legacy.rsn');
  assert.equal(build('sound', 'playback-legacy.rsn').soundScheme, null);
  assert.equal(event(build('sound', 'playback-legacy.rsn', '--sound-scheme', 'custom')).routeSource, 'track');
  assert.equal(run(['build', 'configure', src, '--notes', low.id + ',dead', '--sound-route', 'head',
    '--out', 'playback-invalid.rsn'], /找不到/).code, 'sound-selection');
  build('listen', src, '--source', 'score', '--sound-scheme', 'vanilla', '--track', '1', '--out', 'playback-score.wav');
  build('listen', src, '--source', 'output', '--radius', '300', '--out', 'playback-output.wav');
  for (const name of ['score', 'output']) assert.equal(read('playback-' + name + '.wav').subarray(0, 4).toString(), 'RIFF');
  assert.equal(read(src).toString(), raw);

  // A real recording binding exercises the exact release event through the same CLI and package.
  const rate = 24000;
  write('playback-recording.wav', pcm(Float32Array.from({ length: rate / 2 }, (_, i) => Math.sin(i / 8) / 3), rate));
  const recordingNote = { ...project.tracks[0].clips[0].ns[0], k: 12, tail: { kind: 'recording', ticks: 2 } };
  write('playback-timing.rsn', JSON.stringify({
    ...input, project: { ...project, buildRelease: 'exact', tracks: [{
      ...project.tracks[0], clips: [{ ...project.tracks[0].clips[0], ns: [recordingNote] }],
    }] },
  }));
  write('playback-recording.json', JSON.stringify([{
    id: 'harp', root: 66, license: '测试', file: 'playback-recording.wav',
    layer: { articulation: 'natural', velocity: [0, 1], durationMs: [200, 200], source: '合成测试夹具' },
  }]));
  const missing = run(['build', 'listen', 'playback-timing.rsn', '--sound-scheme', 'heads',
    '--out', 'playback-missing.wav'], /没有.*录音|缺.*录音/);
  assert.equal(missing.issues.find((issue) => issue.level === 'error').code, 'recording-missing');
  run(['samples', 'map', 'playback-timing.rsn', '--file', 'playback-recording.json', '--out', 'playback-recorded.rsn']);
  const timed = build('plan', 'playback-recorded.rsn', '--sound-scheme', 'heads');
  const release = timed.sounds.events[0];
  assert.deepEqual(release.release, { ms: 200, fadeMs: 25 });
  assert.ok(release.recording.sha256);
  build('configure', 'playback-recorded.rsn', '--range', 'heads', '--sound-mode', 'recordings',
    '--out', 'playback-recorded-legacy.rsn');
  const legacy = build('plan', 'playback-recorded-legacy.rsn').sounds;
  assert.equal(legacy.soundScheme, undefined);
  assert.equal(legacy.events[0].event, release.event);
  assert.deepEqual(legacy.events[0].recording, release.recording);
  assert.deepEqual(legacy.events[0].release, release.release);
  const wrong = json('playback-recorded-legacy.rsn');
  wrong.project.tracks[0].clips[0].ns[0].tail.ticks = 3;
  write('playback-wrong-duration.rsn', JSON.stringify(wrong));
  for (const args of [[], ['--sound-scheme', 'heads']]) {
    const diagnosed = build('diagnose', 'playback-wrong-duration.rsn', ...args);
    assert.equal(diagnosed.valid, false);
    assert.match(diagnosed.issues.find((issue) => issue.code === 'recording-missing').message, /没有长约 0.3 秒的录音/);
  }
  assert.equal(run(['timing', 'inspect', 'playback-recorded.rsn', '--sound-scheme', 'heads']).summary.variant, 1);
  build('pack', 'playback-recorded.rsn', '--sound-scheme', 'heads', '--out', 'playback-timing.zip');
  const mapping = JSON.parse(strFromU8(unzipSync(read('playback-timing.zip'))['circuit.json'])).mapping;
  assert.equal(mapping[0].event, 'rsnote:' + release.event);
  assert.deepEqual(mapping[0].release, release.release);
}
