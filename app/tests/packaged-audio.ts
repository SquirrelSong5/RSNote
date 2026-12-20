import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const mac = process.platform === 'darwin';
const read = (file: string) => readFileSync(file);
const document = (file: string) => JSON.parse(read(file).toString('utf8'));

function audible(data: Float32Array) {
  assert.ok(data.every(Number.isFinite));
  const energy = data.reduce((sum, sample) => sum + sample * sample, 0);
  assert.ok(data.length > 400 && Math.sqrt(energy / data.length) > 0.005, 'expected audible PCM');
}

async function checkDesktop() {
  // Run from the isolated copy. Import the same lazy module as the desktop IPC handler.
  const app = (file: string) => pathToFileURL(resolve('app', file)).href;
  globalThis.fetch = async () => { throw Error('Unexpected network request during package probe'); };
  const { writeCircuitPack } = await import(app('native/circuit-pack.js')) as typeof import('../native/circuit-pack.ts');
  const { decode, pcm } = await import(app('cli/audio.js')) as typeof import('../cli/audio.js');
  const { archive, encodeMono, gamePack, makeCue } = await import(app('native/samples.js')) as typeof import('../native/samples.ts');
  const { buildCircuit } = await import(app('domain/circuit.js')) as typeof import('../domain/circuit.ts');
  const { deliverProject } = await import(app('domain/delivery.js')) as typeof import('../domain/delivery.ts');
  const { introFiles } = await import(app('domain/intro.js')) as typeof import('../domain/intro.ts');
  // Signed big-endian 16-bit PCM with two frames at 44100 Hz.
  const aiff = Buffer.from('464f524d0000003241494646434f4d4d000000120001000000020010400eac4400000000000053534e440000000c00000000000000002000c000', 'hex');
  const aiffAudio = await decode(aiff);
  assert.equal(aiffAudio.sampleRate, 44100);
  assert.deepEqual([...aiffAudio.data], [0.25, -0.5]);

  const audio = await decode(read('tone.flac'));
  assert.equal(audio.sampleRate, 24000);
  assert.equal(audio.data.length, 3600);
  const wav = pcm(audio.data, audio.sampleRate);
  const ogg = await encodeMono(audio.data, audio.sampleRate);
  // Ogg Opus, as the Meta Piano catalog downloads it. Opus always decodes at 48 kHz.
  const opus = await decode(read('tone.opus'));
  assert.equal(opus.sampleRate, 48000);
  assert.equal(opus.data.length, 7200);
  audible(opus.data);
  for (const [bytes, rate] of [[read('tone.mp3'), 24000], [read('tone.flac'), 24000], [wav, 24000], [ogg, 44100]] as const) {
    const decoded = await decode(bytes);
    assert.equal(decoded.sampleRate, rate);
    audible(decoded.data);
  }
  const cue = await makeCue({ name: 'Synthetic MP3', kind: 'effect', t: 1, volume: 1, bytes: read('tone.mp3') });
  writeFileSync('cue.ogg', Buffer.from(cue.ogg, 'base64'));
  const { project } = document('mixed.rsn');
  project.cues = [cue];
  const plan = buildCircuit(project);
  assert.equal(plan.sounds.events.filter(event => event.vanilla).length, 15);
  writeFileSync('desktop.zip', await deliverProject(plan, project, 20, async files => archive(files), gamePack, writeCircuitPack));
  const { files, manifest } = await introFiles(plan, project);
  assert.ok(manifest.stations.length > 0);
  writeFileSync('intro.zip', archive(files));
  console.log('Packaged desktop lazy import, all six decode paths, encoder and delivery completed.');
}

async function checkPackage(dist: string) {
  assert.ok(mac || process.platform === 'win32', 'Expected a Windows or macOS release');
  const { threeRouteProject } = await import('./playback-circuit-fixture.ts');
  const { decode } = await import('../cli/audio.js');
  const { unzipSync } = await import('fflate');
  const work = mkdtempSync(join(tmpdir(), 'rsnote-packaged-audio-'));
  console.log('Evidence: ' + work);
  for (let dir = work; ; dir = dirname(dir)) {
    assert.ok(!existsSync(join(dir, 'node_modules')), 'Use a temporary directory outside development dependencies');
    if (dir === dirname(dir)) break;
  }
  const resources = join(dist, mac ? 'Contents/Resources' : 'resources');
  const cliName = mac ? 'rsnote' : 'rsnote.exe';
  const cli = join(work, cliName);
  cpSync(join(resources, 'app'), join(work, 'app'), { recursive: true });
  assert.ok(!existsSync(join(work, 'app', 'node_modules')), 'Expected bundled desktop dependencies');
  cpSync(join(mac ? resources : dist, 'bin', cliName), cli);
  cpSync(import.meta.filename, join(work, 'probe.ts'));
  for (const ext of ['mp3', 'flac', 'opus'])
    cpSync(join(import.meta.dirname, 'audio-fixtures', 'tone.' + ext + '.fixture'), join(work, 'tone.' + ext));
  writeFileSync(join(work, 'mixed.rsn'), JSON.stringify({
    format: 'RSNote-prototype-1', project: threeRouteProject(),
  }));
  const profile = join(work, 'profile');
  mkdirSync(profile);
  const env = {
    SystemRoot: process.env.SystemRoot,
    APPDATA: profile, LOCALAPPDATA: profile, HOME: profile, USERPROFILE: profile,
    TMP: work, TEMP: work, TMPDIR: work, RSNOTE_PROFILE: profile, RSNOTE_AUDIO_SINK: work,
  };
  const run = (exe: string, args: string[]) => execFileSync(exe, args, {
    cwd: work, env, windowsHide: true, encoding: 'utf8', timeout: 30000,
  });
  console.log(run(process.execPath, ['--no-global-search-paths', 'probe.ts', '--isolated']).trim());
  run(cli, ['build', 'bundle', 'mixed.rsn', '--out', 'cli.zip', '--json']);
  run(cli, ['import', 'tone.mp3', '--into', 'mixed.rsn', '--out', 'reference.rsn', '--json']);
  run(cli, ['export', 'reference.rsn', '--mix', 'ref', '--end', '2', '--out', 'reference.wav', '--json']);
  audible((await decode(read(join(work, 'reference.wav')))).data);
  const cue = read(join(work, 'cue.ogg'));
  const clip = 'clip_' + createHash('sha256').update(cue).digest('hex');
  for (const name of ['desktop.zip', 'cli.zip']) {
    const files = unzipSync(read(join(work, name)));
    assert.ok(files['structure.nbt']?.length > 100);
    const pack = unzipSync(files['resources.zip']);
    const json = (path: string) => JSON.parse(Buffer.from(pack[path]).toString('utf8'));
    assert.deepEqual(Object.keys(json('assets/minecraft/sounds.json')), ['block.note_block.flute']);
    const expected = ['note.harp.121'];
    if (name === 'desktop.zip') {
      expected.unshift(clip);
      assert.deepEqual(Buffer.from(pack['assets/rsnote/sounds/' + clip + '.ogg']), cue);
      assert.ok(files['performance.zip']?.length);
    }
    assert.deepEqual(Object.keys(json('assets/rsnote/sounds.json')), expected);
    const oggs = Object.entries(pack).filter(([path]) => path.endsWith('.ogg'));
    assert.ok(oggs.length >= 2);
    for (const [, bytes] of oggs) audible((await decode(Buffer.from(bytes))).data);
  }
  assert.ok(Object.keys(unzipSync(read(join(work, 'intro.zip')))).some(path => path.endsWith('.nbt')));
  console.log('Verified audible Ogg resources and structure from both deliveries, intro and CLI MP3 reference.');
}

if (process.argv[2] === '--isolated') await checkDesktop();
else await checkPackage(resolve(process.argv[2] ?? process.env.RSNOTE_DIST ??
  join('release', mac ? 'RSNote.app' : 'RSNote-win-' + process.arch)));
