// 端到端验收的界面部分：开发版 Electron 隐藏、离屏、静音，临时 profile，保存对话框由测试进程内替身返回临时路径。
// 只打开验收脚本生成的合成工程，核对界面读到的音符、分线与导出蓝图和 CLI 一致，并确认打开工程不改动原文件。
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchElectron, structureAdvanced } from './headless.ts';

const sha = (f: string) => createHash('sha256').update(readFileSync(f)).digest('hex');

export async function uiCompare({
  app,
  home,
  project,
  cli,
  shots,
}: {
  app: string;
  home: string;
  project: string;
  cli: (args: string[], fail?: boolean) => any;
  shots: string;
}) {
  mkdirSync(home, { recursive: true });
  const compile = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'compile'], {
    cwd: app,
    encoding: 'utf8',
    windowsHide: true,
    shell: process.platform === 'win32',
  });
  if (compile.status !== 0)
    throw Error('npm run compile 失败：' + (compile.stderr || compile.stdout).slice(-800));
  // 登记到界面使用的同一临时 profile。
  const reg = spawnSync(
    process.execPath,
    [join(app, 'cli', 'main.js'), 'projects', 'add', project, '--json'],
    {
      cwd: app,
      env: {
        ...process.env,
        HOME: home,
        USERPROFILE: home,
        RSNOTE_PROFILE: home,
        APPDATA: join(home, 'AppData'),
      },
      encoding: 'utf8',
      windowsHide: true,
    },
  );
  if (reg.status !== 0) throw Error('projects add 失败：' + reg.stderr);
  const before = sha(project);
  const cliNotes = new Map<string, number>();
  const summary = cli(['inspect', project]);
  for (const t of summary.tracks)
    for (const n of cli(['inspect', project, '--track', String(t.index)]).notes)
      cliNotes.set(n.id, t.index - 1);
  const diag = cli(['build', 'diagnose', project]);
  const cliPlan = join(shots, 'work', 'U1-CLI蓝图.json');
  cli(['build', 'plan', project, '--out', cliPlan]);
  const cliFn = join(shots, 'work', 'U1-CLI放置.mcfunction');
  cli(['build', 'export', cliPlan, '--out', cliFn]);

  const electron = await launchElectron({ profile: home, source: app });
  const errors: string[] = [];
  let step = '启动';
  const page = await electron.firstWindow();
  await structureAdvanced(page);
  try {
    page.setDefaultTimeout(15000);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', async (d) => {
      errors.push('dialog: ' + d.message());
      await d.dismiss();
    });
    const saveDir = join(home, 'ui-export');
    mkdirSync(saveDir, { recursive: true });
    await electron.evaluate(({ dialog }, dir) => {
      dialog.showSaveDialog = async (...args: any[]) => ({
        canceled: false,
        filePath: dir + '/ui.' + args.at(-1).filters[0].extensions[0],
      });
    }, saveDir);
    step = '首页最近工程';
    await page.waitForSelector('#recent button');
    await page.click('#recent button');
    step = '编辑器音符';
    await page.waitForSelector('#grid [data-n]');
    await page.waitForTimeout(300);
    const readNotes = () => page.$$eval('#grid [data-n]', (els) =>
      els.map(
        (e) => [(e as HTMLElement).dataset.n!, Number((e as HTMLElement).dataset.track)] as const,
      ),
    );
    const first = await readNotes();
    await page.screenshot({ path: join(shots, 'U1-编辑器.png') });
    // 写音首屏按视口渲染。进入叠层并适配全曲后，验收工程中的所有音符都应可见。
    await page.click('[data-a=overview]');
    await page.dblclick('#zoom');
    const uiNotes = new Map(await readNotes());
    const wrongTrack = [...first, ...uiNotes].filter(([id, r]) => cliNotes.get(id) !== r);
    const missing = [...cliNotes.keys()].filter((id) => !uiNotes.has(id));
    await page.screenshot({ path: join(shots, 'U1-全曲.png') });
    await page.click('[data-a=overview]');
    step = '结构视图';
    await page.click('#structure-launch [data-a=engineering]');
    await page.waitForSelector('#eng-canvas');
    await page.waitForSelector('[data-lane]');
    const lanes = await page.$$eval('[data-lane]', (els) =>
      els.map((e) => (e as HTMLElement).dataset.tip ?? ''),
    );
    const uiHits = lanes
      .map((t) => /入口 Z = (\d+) · (\d+) 次触发/.exec(t))
      .filter(Boolean)
      .map((m) => `${m![1]}:${m![2]}`);
    const cliHits = diag.lanes.map((l: any) => `${l.z}:${l.hits}`);
    await page.screenshot({ path: join(shots, 'U1-结构.png') });
    step = '界面导出';
    const exported: Record<string, string> = {};
    for (const format of ['json', 'mcfunction']) {
      await page.selectOption('#eng-format', format);
      await page.click('#eng-export');
      const f = join(saveDir, 'ui.' + format);
      for (let i = 0; i < 50 && !existsSync(f); i++) await page.waitForTimeout(100);
      exported[format] = f;
    }
    const uiPlan = JSON.parse(readFileSync(exported.json, 'utf8'));
    const cp = JSON.parse(readFileSync(cliPlan, 'utf8'));
    const norm = (p: any) =>
      p.blocks
        .map(
          (b: any) =>
            `${b.x},${b.y},${b.z},${b.id},${JSON.stringify(b.props)},${b.t ?? ''},${b.noteId ?? ''}`,
        )
        .sort()
        .join('\n');
    const samePlan =
      norm(uiPlan) === norm(cp) && uiPlan.latency === cp.latency && uiPlan.hits === cp.hits;
    const sameFn = readFileSync(exported.mcfunction, 'utf8') === readFileSync(cliFn, 'utf8');
    await electron.close();
    const after = sha(project);
    const problems = [
      wrongTrack.length && `界面 ${wrongTrack.length} 个音符轨号与 CLI 不同`,
      missing.length && `叠层适配后仍有 ${missing.length}/${cliNotes.size} 个音符未渲染`,
      uiHits.join() !== [...cliHits].sort().join() &&
        uiHits.sort().join() !== [...cliHits].sort().join() &&
        `分线 界面 ${uiHits} ≠ CLI ${cliHits}`,
      !samePlan &&
        `界面导出蓝图与 CLI 方块/时序不同（界面 ${uiPlan.blocks.length} 方块 hits ${uiPlan.hits}，CLI ${cp.blocks.length} / ${cp.hits}）`,
      !sameFn && '界面导出 mcfunction 与 CLI 文本不同',
      before !== after && '打开工程后原文件被改动',
      errors.length && '页面错误：' + errors.slice(0, 3).join('；'),
    ].filter(Boolean) as string[];
    return {
      status: problems.length ? 'fail' : 'pass',
      detail:
        `首屏 ${first.length}，全曲渲染 ${uiNotes.size}/${cliNotes.size} 个音符，轨号偏差 ${wrongTrack.length}；分线（Z:触发）界面 ${uiHits.join(' ')} / CLI ${cliHits.join(' ')}；` +
        `界面导出蓝图${samePlan ? '与 CLI 方块、刻与 latency 完全相同' : '不同'}，mcfunction ${sameFn ? '逐字相同' : '不同'}；原工程 SHA-256 ${before === after ? '未变' : '已变'}` +
        (problems.length ? '。问题：' + problems.join('；') : ''),
    };
  } catch (e) {
    await page.screenshot({ path: join(shots, 'U1-失败.png') }).catch(() => {});
    throw Error(
      `${step}：${(e as Error).message.split(/\r?\n/)[0]}；页面错误 ${errors.slice(0, 3).join('；') || '无'}`,
    );
  } finally {
    await electron.close().catch(() => {});
  }
}

/** 编辑器导入多轨建议 v2，只勾选第 1、4 项采纳，保存后与 CLI --only 1,4 结果对照，再撤销并保存，核对回到原稿。 */
export async function uiProposal({
  app,
  home,
  project,
  proposal,
  cliOnly,
  cli,
  shots,
}: {
  app: string;
  home: string;
  project: string;
  proposal: string;
  cliOnly: string;
  cli: (args: string[], fail?: boolean) => any;
  shots: string;
}) {
  mkdirSync(home, { recursive: true });
  const reg = spawnSync(
    process.execPath,
    [join(app, 'cli', 'main.js'), 'projects', 'add', project, '--json'],
    {
      cwd: app,
      env: {
        ...process.env,
        HOME: home,
        USERPROFILE: home,
        RSNOTE_PROFILE: home,
        APPDATA: join(home, 'AppData'),
      },
      encoding: 'utf8',
      windowsHide: true,
    },
  );
  if (reg.status !== 0) throw Error('projects add 失败：' + reg.stderr);
  const key = (file: string) =>
    (cli(['triggers', file]) as any[])
      .map((n) => `${n.id}:${n.r}:${n.t}:${n.i}:${n.k}`)
      .sort()
      .join('\n');
  const original = key(project);
  const electron = await launchElectron({ profile: home, source: app });
  const page = await electron.firstWindow();
  await structureAdvanced(page);
  const errors: string[] = [];
  let step = '打开工程';
  try {
    page.setDefaultTimeout(15000);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', async (d) => {
      errors.push('dialog: ' + d.message());
      await d.dismiss();
    });
    await page.waitForSelector('#recent button');
    await page.click('#recent button');
    await page.waitForSelector('#grid [data-n]');
    step = '导入建议';
    await page.setInputFiles('#file', proposal);
    await page.waitForSelector('[data-a=trialops]');
    const full = (await page.textContent('[data-a=trialops]'))?.trim();
    step = '选择操作';
    await page.click('[data-a=trialops]');
    await page.waitForSelector('dialog input[name=op]');
    for (const v of ['2', '3']) await page.uncheck(`dialog input[name=op][value="${v}"]`);
    await page.click('dialog button[type=submit]');
    await page.waitForFunction(() =>
      document.querySelector('[data-a=trialops]')?.textContent?.includes('2/4'),
    );
    const summary = await page.textContent('#delta');
    await page.screenshot({ path: join(shots, 'U2-编辑器部分采纳.png') });
    step = '采用并保存';
    const h0 = sha(project);
    await page.click('[data-a=accept]');
    await page.keyboard.press('Control+S');
    for (let i = 0; i < 60 && sha(project) === h0; i++) await page.waitForTimeout(100);
    const accepted = key(project);
    const cliKey = key(cliOnly);
    step = '撤销并保存';
    const h1 = sha(project);
    await page.click('[data-a=undo]');
    await page.keyboard.press('Control+S');
    for (let i = 0; i < 60 && sha(project) === h1; i++) await page.waitForTimeout(100);
    const undone = key(project);
    const problems = [
      accepted !== cliKey && '编辑器部分采纳结果与 CLI --only 1,4 不同',
      undone !== original && '撤销后未回到原稿',
      errors.length && '页面错误：' + errors.slice(0, 3).join('；'),
    ].filter(Boolean) as string[];
    return {
      status: problems.length ? 'fail' : 'pass',
      detail:
        `编辑器「导入外部修改」载入 4 项建议（${full}），只勾选第 1、4 项（${summary?.trim()}），采用后保存的触发与 CLI apply --only 1,4 ${accepted === cliKey ? '逐音相同' : '不同'}；一次撤销后保存${undone === original ? '回到原稿' : '未回到原稿'}` +
        (problems.length ? '。问题：' + problems.join('；') : ''),
    };
  } catch (e) {
    await page.screenshot({ path: join(shots, 'U2-失败.png') }).catch(() => {});
    throw Error(
      `${step}：${(e as Error).message.split(/\r?\n/)[0]}；页面错误 ${errors.slice(0, 3).join('；') || '无'}`,
    );
  } finally {
    await electron.close().catch(() => {});
  }
}
