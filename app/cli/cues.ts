import { writeDiagnostics } from '../domain/write-diagnostics.ts';
import { parseArgs } from 'node:util';
import { readFile, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { readDoc, writeNew } from './workflow.js';
import { serialize } from '../native/storage.js';
import { cueLimit, editCues, type Cue } from '../domain/cues.ts';
import { uid } from '../domain/score.js';
import { makeCue } from '../native/samples.ts';
import { play, pcm, decode } from './audio.js';
const help = `rsnote cues list 工程.rsn
rsnote cues add 工程.rsn --file 人声.wav --kind vocal --tick 12 [--volume 85] --out 新.rsn
rsnote cues set 工程.rsn --index 1 [--kind effect] [--tick 3] [--volume 50] --out 新.rsn
rsnote cues remove 工程.rsn --index 1 --out 新.rsn
rsnote cues preview 工程.rsn --index 1 [--out 片段.wav]
起点为红石刻。音量 1–100。vocal 为人声，effect 为电子音效。用 build bundle 导出实体线路与命令演出。`;
const flags = {
  add: ['file', 'kind', 'tick', 'volume', 'out'],
  set: ['index', 'kind', 'tick', 'volume', 'out'],
  remove: ['index', 'out'],
  list: [],
  preview: ['index', 'out'],
};
export async function run(args: string[]) {
  if (!args.length || args.includes('--help')) return help;
  const [op, ...rest] = args;
  if (!Object.hasOwn(flags, op)) throw Error('请查看 cues --help');
  const { positionals, values, tokens } = parseArgs({
    args: rest,
    allowPositionals: true,
    tokens: true,
    options: Object.fromEntries(flags[op].map((k) => [k, { type: 'string' }])),
  });
  if (
    positionals.length !== 1 ||
    tokens.filter((t) => t.kind === 'option').length !== Object.keys(values).length
  )
    throw Error('请指定一个工程并检查参数是否重复');
  const v = values as Record<string, string>,
    { doc } = readDoc(positionals[0]),
    p = doc.project;
  const list: Cue[] = p.cues ?? [];
  const info = (items: Cue[]) => items.map(({ ogg, ...meta }, i) => ({ index: i + 1, ...meta }));
  if (op === 'list') return info(list);
  const i = op === 'add' ? list.length : Number(v.index) - 1,
    c = list[i];
  if (op !== 'add' && !c) throw Error('请用 --index 指定已有片段序号');
  if (op === 'preview') {
    const { data, sampleRate } = await decode(Buffer.from(c.ogg, 'base64'));
    const wave = pcm(
      data.map((n) => n * c.volume),
      sampleRate,
    );
    if (v.out) {
      if (!/\.wav$/i.test(v.out)) throw Error('请指定 .wav 文件');
      return writeNew(v.out, wave, false);
    }
    play(wave, 1);
    return { played: c.name };
  }
  if (!/\.rsn$/i.test(v.out ?? '')) throw Error('请另存为 .rsn 工程');
  const patch = {
    t: Number(v.tick ?? c?.t ?? 0),
    kind: (v.kind ?? c?.kind ?? 'vocal') as Cue['kind'],
    volume: v.volume === undefined ? (c?.volume ?? 1) : Number(v.volume) / 100,
  };
  let next: Cue = null;
  if (op === 'add') {
    if (!v.file || (await stat(v.file)).size > cueLimit)
      throw Error('请用 --file 指定 64 MiB 以内的人声或音效文件');
    next = await makeCue({ ...patch, bytes: await readFile(v.file), name: basename(v.file) });
  } else if (op === 'set') next = { ...c, ...patch };
  p.cues = editCues(list, i, next);
  p.revision = uid();
  writeNew(v.out, serialize(doc), false);
  return { out: v.out, revision: p.revision, cues: info(p.cues), ...writeDiagnostics(p) };
}
