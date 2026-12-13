import { parseArgs } from 'node:util';
import { basename, extname } from 'node:path';
import { stat, readFile } from 'node:fs/promises';
import { readDoc, writeNew, profile } from './workflow.js';
import { atomic, serialize } from '../native/storage.js';
import { registerProject } from '../native/library.js';
import { makeSample, makePack, readPack, installPack } from '../native/samples.ts';
import { publicSounds, sourceLimit, mergeSamples, sampleInfo } from '../domain/samples.ts';
import { packVersion } from '../native/minecraft.js';
import { uid } from '../domain/score.js';
import { render, play } from './audio.js';
import { voices } from '../domain/catalog.js';
const help = `rsnote samples catalog | list 工程.rsn
rsnote samples add 工程.rsn --voice harp (--file 单音.wav | --public piano) [--name 名称] [--replace] --out 新.rsn
rsnote samples rename 工程.rsn --voice harp --name 名称 --out 新.rsn
rsnote samples remove 工程.rsn --voice harp --out 新.rsn
rsnote samples original 工程.rsn --voice harp --out 原文件.wav
rsnote samples preview 工程.rsn --voice harp [--out 试听.wav]
rsnote samples pack 工程.rsn --out 音色.zip
rsnote samples import 工程.rsn --file 音色.zip [--replace] --out 新.rsn
rsnote samples install 工程.rsn --world 存档目录
同一音符盒槽位会全局换声。编辑可用 --dry-run 或 --in-place --revision 版本。仅 install 写入存档，不覆盖已有 resources.zip。`;
const save = ['dry-run', 'in-place', 'revision', 'out'];
const options = {
  catalog: [],
  list: [],
  add: [...save, 'voice', 'name', 'file', 'public', 'replace', 'license'],
  remove: [...save, 'voice'],
  rename: [...save, 'voice', 'name'],
  original: ['voice', 'out'],
  preview: ['voice', 'out'],
  pack: ['out'],
  import: [...save, 'file', 'replace'],
  install: ['world'],
};
async function input(file, max) {
  if (!file || (await stat(file)).size > max) throw Error('需要 --file 指定大小合适的音色或资源包');
  return new Uint8Array(await readFile(file));
}
type Options = Partial<
  Record<'voice' | 'world' | 'file' | 'name' | 'license' | 'public' | 'out' | 'revision', string> &
    Record<'in-place' | 'dry-run' | 'replace', boolean>
>;
export async function run(args: string[]) {
  if (!args.length || args.includes('--help')) return help;
  const [op, ...rest] = args;
  if (!Object.hasOwn(options, op)) throw Error('请查看 samples --help');
  const { values, positionals, tokens } = parseArgs({
    args: rest,
    options: Object.fromEntries(
      options[op].map((k) => [
        k,
        { type: ['in-place', 'replace', 'dry-run'].includes(k) ? 'boolean' : 'string' },
      ]),
    ),
    allowPositionals: true,
    tokens: true,
  });
  const v = values as Options;
  if (tokens.filter((t) => t.kind === 'option').length !== Object.keys(v).length)
    throw Error('参数重复');
  if (positionals.length !== (op === 'catalog' ? 0 : 1)) throw Error('参数数量错误');
  if (op === 'catalog') return publicSounds;
  const [path] = positionals,
    { doc, expected } = readDoc(path),
    p = doc.project,
    list = p.samples ?? [],
    dry = !!v['dry-run'];
  if (v.revision !== undefined && v.revision !== p.revision) throw Error('工程版本已变化');
  if (op === 'list') return sampleInfo(list);
  if (op === 'pack' || op === 'install') {
    const ver = await packVersion(profile, p.gameVersion);
    if (op === 'install') {
      if (!v.world) throw Error('需要 --world 指定存档目录');
      return { installed: await installPack(v.world, p, ver) };
    }
    if (!/\.zip$/i.test(v.out ?? '')) throw Error('请指定 .zip 文件');
    return writeNew(v.out, makePack(p, ver), false);
  }
  const id = v.voice,
    sample = list.find((s) => s.id === id);
  if (op !== 'import' && !voices.some((s) => s.id === id))
    throw Error('需要 --voice 指定有效的槽位 ID');
  if (!['add', 'import'].includes(op) && !sample) throw Error('该槽位尚无自定义音色');
  if (op === 'original') {
    if (extname(v.out ?? '').toLowerCase() !== extname(sample.file).toLowerCase())
      throw Error('请保留原文件扩展名');
    return writeNew(v.out, Buffer.from(sample.original, 'base64'), false);
  }
  if (op === 'preview') {
    const data = await render(
      [{ i: voices.findIndex((v) => v.id === id), k: 12, t: 0, a: 1 }],
      p,
      {},
      0,
      150,
    );
    if (!v.out) {
      play(data, 1);
      return { played: true };
    }
    if (!/\.wav$/i.test(v.out)) throw Error('请指定 .wav 文件');
    return writeNew(v.out, data, false);
  }
  if (
    v['in-place']
      ? v.out !== undefined || !v.revision || !/\.rsn$/i.test(path)
      : (!dry || v.out !== undefined) && !/\.rsn$/i.test(v.out ?? '')
  )
    throw Error('请指定 --out 新.rsn 或 --in-place --revision 版本');
  if (op === 'add') {
    if (!!v.public === !!v.file) throw Error('请指定 --public 或 --file 其中一项');
    if (!v.replace && sample) throw Error('请用 --replace 确认替换');
    const s = await makeSample(
      {
        id,
        key: v.public,
        name: v.name,
        license: v.license,
        file: v.file && basename(v.file),
        bytes: v.file && (await input(v.file, sourceLimit)),
      },
      profile,
      list,
    );
    p.samples = mergeSamples(list, [s], v.replace);
  } else if (op === 'import') {
    p.samples = mergeSamples(list, await readPack(await input(v.file, 32 * 1048576)), v.replace);
  } else if (op === 'remove') p.samples = list.filter((x) => x.id !== id);
  else {
    if (!v.name?.trim()) throw Error('请指定 --name');
    sample.name = v.name.trim();
  }
  p.revision = uid();
  const data = serialize(doc);
  const out = v['in-place'] ? path : v.out;
  if (!dry) {
    if (v['in-place']) await atomic(path, data, { expected, backup: true });
    else writeNew(out, data, false);
    await registerProject(profile, out, p.name).catch(() => {});
  }
  return {
    dryRun: dry,
    out: dry ? null : out,
    revision: p.revision,
    samples: sampleInfo(p.samples),
  };
}
