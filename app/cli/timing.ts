import { writeDiagnostics } from '../domain/write-diagnostics.ts';
import { creditsPath, creditsText, hasRecordings } from '../domain/project-credits.ts';
import { activityScope } from './activity.ts';
import { parseArgs } from 'node:util';
import { closeSync, fsyncSync, openSync, unlinkSync, writeFileSync } from 'node:fs';
import { decode, pcm } from './audio.js';
import { readDoc } from './workflow.js';
import { BuildSoundError, soundScheme } from './build-sound.ts';
import { uid } from '../domain/score.js';
import { serialize } from '../native/storage.js';
import { sampleKey } from '../domain/multisample.ts';
import { soundRanges, type SoundRange } from '../domain/sound-plan.ts';
import {
  inspectTiming,
  releaseModes,
  releaseVariant,
  tickMs,
  timingHandoff,
  validRelease,
  type ReleaseMode,
} from '../domain/note-timing.ts';

const scope = ['track', 'start', 'end', 'release', 'range', 'sound-scheme'];
export const commands = {
  inspect: [...scope, 'notes'],
  configure: ['release', 'revision', 'dry-run', 'out'],
  handoff: [...scope, 'out'],
  render: [...scope, 'out'],
};

const help = `rsnote timing inspect 工程.rsn [--track N] [--start 刻] [--end 刻] [--release natural|exact] [--range extended|heads] [--notes]
rsnote timing configure 工程.rsn --release natural|exact [--revision 版本] (--dry-run | --out 新.rsn)
rsnote timing handoff 工程.rsn [范围] [--release natural|exact] [--range extended|heads] --out 时序.json
rsnote timing render 工程.rsn [范围] [--release natural|exact] [--range extended|heads] --out 对照.wav
实录始终原速、原增益，不拉伸、不循环、不补触发。natural 保留每条录音的自然音尾。
exact 仅对头颅实录在谱面终点加 25 ms 线性淡出，生成独立声音事件，同音和弦互不影响。
底座事件被同一底座的所有音共用，纯红石无法单独收音，保留自然原音并给出 timing-base。
录音短于谱面时保留自然衰减并给出 timing-short。1 刻 = 0.1 秒 = 2 游戏刻。
build plan、check、bundle 自动读取工程的收音方式。handoff 输出 RSNote-timing-1 独立时序数据。
inspect、handoff、render 接受 --sound-scheme vanilla|auto|no-heads|heads|custom|legacy，
与旧选项 --range 互斥。默认使用已保存的方案和覆盖。
stop.safe 为 false 表示 stopsound 会误停同一事件的其他声音。render 只写 --out，不播放；工程有录音时旁边另写同名 .CREDITS.txt 署名。`;

function tick(value: string | undefined, name: string) {
  if (value === undefined) return undefined;
  if (!/^\d+$/.test(value) || Number(value) > 360000) throw Error(name + ' 须为 0–360000 的整数刻');
  return Number(value);
}

function scoped(project: any, v: Record<string, string | boolean | undefined>) {
  const release = v.release as string | undefined;
  if (release !== undefined && !validRelease(release)) throw Error('--release 须为 ' + releaseModes.join(' 或 '));
  const range = v.range as string | undefined;
  if (range !== undefined && !(soundRanges as readonly string[]).includes(range))
    throw Error('--range 须为 extended 或 heads');
  if (range === 'vanilla') throw Error('--range 须为 extended 或 heads，只用游戏原声时不用录音，没有音尾可核对');
  const start = tick(v.start as string, '--start') ?? 0;
  const end = tick(v.end as string, '--end') ?? Infinity;
  if (end <= start) throw Error('--end 须大于 --start');
  const scheme = soundScheme(v['sound-scheme'] as string | undefined);
  if (range !== undefined && scheme !== undefined)
    throw new BuildSoundError('sound-conflict', '--sound-scheme 与 --range 互斥');
  let q = range !== undefined || scheme !== undefined
    ? { ...project, buildSoundScheme: scheme ?? undefined }
    : project;
  if (v.track !== undefined) {
    const r = Number(v.track);
    if (!/^\d+$/.test(v.track as string) || r < 1 || r > project.tracks.length) throw Error('--track 超出音轨数');
    q = { ...q, tracks: project.tracks.map((t: any, j: number) => (j === r - 1 ? t : { ...t, clips: [] })) };
  }
  const { plan, report } = inspectTiming(q, {
    range: (range as SoundRange) ?? project.buildRange,
    release: (release as ReleaseMode) ?? project.buildRelease ?? 'natural',
    start,
    end,
  });
  const errors = plan.issues.filter((i) => i.level === 'error');
  if (errors.length) throw Object.assign(Error(errors[0].message), { issues: plan.issues });
  return { q, plan, report, start };
}

function write(out: string, data: string | Uint8Array) {
  let fd: number;
  try {
    fd = openSync(out, 'wx');
  } catch (error) {
    if (error.code === 'EEXIST') throw Error('文件已存在 ' + out);
    throw error;
  }
  try {
    try {
      writeFileSync(fd, data);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    unlinkSync(out);
    throw error;
  }
  return { out, bytes: Buffer.byteLength(data) };
}

async function render(q: any, report: ReturnType<typeof inspectTiming>['report'], start: number) {
  const rate = 32000;
  const samples = new Map((q.samples ?? []).filter((s: any) => s.layer).map((s: any) => [sampleKey(s), s]));
  const decoded = new Map<string, Awaited<ReturnType<typeof decode>>>();
  const notes = report.notes.filter((n) => n.recording);
  if (!notes.length) throw Error('所选范围没有实录音，无法生成录音对照');
  const parts = [];
  let frames = 0;
  for (const n of notes) {
    const sample: any = samples.get(n.recording.key);
    if (!sample?.original) throw Error('缺少原始录音：' + n.recording.key);
    if (!decoded.has(sample.sha256)) decoded.set(sample.sha256, await decode(Buffer.from(sample.original, 'base64')));
    const audio = decoded.get(sample.sha256);
    const data = n.release === 'variant' ? releaseVariant(audio.data, audio.sampleRate, n.writtenMs) : audio.data;
    const offset = Math.round(((n.t - start) * tickMs * rate) / 1000);
    const length = Math.ceil((data.length * rate) / audio.sampleRate);
    frames = Math.max(frames, offset + length);
    parts.push({ data, gain: n.level ?? 1, ratio: audio.sampleRate / rate, offset, length });
  }
  if (frames > rate * 1800) throw Error('录音对照限 30 分钟，请缩短范围');
  const mix = new Float32Array(frames);
  // Original speed: ratio is only the file's sample rate.
  for (const { data, gain, ratio, offset, length } of parts)
    for (let j = 0; j < length; j++) {
      const x = j * ratio, k = Math.floor(x);
      if (k >= data.length) break;
      mix[offset + j] += gain * (data[k] + ((data[k + 1] ?? 0) - data[k]) * (x - k));
    }
  return { bytes: pcm(mix, rate), seconds: frames / rate, recordings: decoded.size };
}

export async function run(args: string[]) {
  const { values: v, positionals, tokens } = parseArgs({
    args,
    tokens: true,
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      track: { type: 'string' },
      start: { type: 'string' },
      end: { type: 'string' },
      release: { type: 'string' },
      range: { type: 'string' },
      'sound-scheme': { type: 'string' },
      notes: { type: 'boolean' },
      revision: { type: 'string' },
      'dry-run': { type: 'boolean' },
      out: { type: 'string' },
    },
  });
  const [cmd, path, ...extra] = positionals;
  if (v.help || !cmd) return help;
  if (!Object.hasOwn(commands, cmd)) throw Error('未知 timing 子命令：' + cmd);
  const allowed = new Set<string>([...commands[cmd as keyof typeof commands], 'help']);
  const seen = new Set<string>();
  for (const token of tokens) {
    if (token.kind !== 'option') continue;
    const key = token.name;
    if (!allowed.has(key)) throw Error(`timing ${cmd} 不支持 --${key}`);
    if (seen.has(key) || v[key] === '') throw Error('无效或重复参数 --' + key);
    seen.add(key);
  }
  if (!path || extra.length) throw Error('请指定一个 .rsn 工程');
  if (cmd === 'handoff' && !/\.json$/i.test(v.out ?? '')) throw Error('请指定 --out 新.json');
  if (cmd === 'render' && !/\.wav$/i.test(v.out ?? '')) throw Error('请指定 --out 新.wav');
  if (cmd === 'configure' && v.out && !/\.rsn$/i.test(v.out)) throw Error('请指定 --out 新.rsn');
  const { doc } = readDoc(path);
  const project = doc.project;
  if (cmd === 'configure') {
    if (!validRelease(v.release)) throw Error('--release 须为 ' + releaseModes.join(' 或 '));
    if (v.revision !== undefined && v.revision !== project.revision) throw Error('工程版本已变化');
    if (!!v['dry-run'] === !!v.out) throw Error('请指定 --out 或 --dry-run 之一');
    const next = { ...project, buildRelease: v.release === 'natural' ? undefined : v.release, revision: uid() };
    const { report } = inspectTiming(next, {});
    const result = { release: v.release, revision: project.revision, summary: report.summary, issues: report.issues, ...writeDiagnostics(next) };
    if (v['dry-run']) return { ...result, dryRun: true };
    return { ...result, ...write(v.out, serialize({ ...doc, project: next })), outputRevision: next.revision };
  }
  const { q, report, start } = scoped(project, v);
  activityScope({ start, end: v.end === undefined ? undefined : Number(v.end), tracks: v.track === undefined ? undefined : [Number(v.track)] });
  if (cmd === 'inspect')
    return {
      project: project.name,
      revision: project.revision,
      range: report.range,
      release: report.release,
      summary: report.summary,
      issues: report.issues,
      ...(v.notes ? { notes: report.notes } : {}),
    };
  if (cmd === 'handoff') {
    const data = timingHandoff(report, project);
    return { ...write(v.out, JSON.stringify(data, null, 2)), format: data.format, notes: data.notes.length, summary: report.summary };
  }
  const audio = await render(q, report, start);
  const saved = write(v.out, audio.bytes);
  return {
    ...saved,
    ...(hasRecordings(q) && { credits: write(creditsPath(v.out), creditsText(q)).out }),
    release: report.release,
    seconds: audio.seconds,
    recordings: audio.recordings,
    summary: report.summary,
  };
}
