// Run separately after compile. Only the offscreen Electron test profile is addressed.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmdirSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { readTable, silentCount } from './cli-coverage.ts';
import { launchElectron } from './headless.ts';

mkdirSync('test-output', { recursive: true });
const profile = mkdtempSync(resolve('test-output/desktop-session-'));
const file = (name: string) => join(profile, name);
const song = file('song.rsn');
const snapshot = file('snapshot.rsn');
const directory = file('saved');
mkdirSync(directory);
writeFileSync(file('preferences.json'), JSON.stringify({ directory: profile, auto: false }));
const packed = process.env.RSNOTE_TEST_CLI;
const checked = new Set<string>();
function cli(args: string[], input?: unknown, fail = false) {
  const result = spawnSync(
    packed || process.execPath,
    [...(packed ? [] : ['cli/main.js']), ...args, '--json'],
    {
      windowsHide: true,
      timeout: 18000,
      encoding: 'utf8',
      input: JSON.stringify(input),
      env: {
        ...process.env,
        HOME: profile,
        USERPROFILE: profile,
        APPDATA: profile,
        LOCALAPPDATA: profile,
        RSNOTE_PROFILE: profile,
        RSNOTE_AUDIO_SINK: profile,
        RSNOTE_SESSION: 'desktop-test',
      },
    },
  );
  if (result.error) throw result.error;
  assert.equal(
    result.status,
    fail ? 1 : 0,
    args.join(' ') + ' ' + (result.stderr || result.stdout),
  );
  if (!fail && args[0] === 'desktop') checked.add(args[1] || 'status');
  return JSON.parse(fail ? result.stderr : result.stdout);
}
const desktop = (...args: string[]) => cli(['desktop', ...args]);
const apply = (action: string, revision: string, ops: unknown) =>
  cli(['desktop', action, '--revision', revision, '--ops', '-'], ops);
const reject = (args: string[], input?: unknown) => cli(['desktop', ...args], input, true).error;
const disk = () => readFileSync(song, 'utf8');
cli(['new', '--game', '26.1.2', '--template', 'sample', '--out', song]);
const original = disk();
const source = JSON.parse(original).project;
const firstClip = source.tracks[0].clips[0];
const firstNotes = firstClip.ns.filter((n: { t: number }) => n.t >= 0 && n.t < 20);
assert.ok(firstNotes.length);
const app = await launchElectron({ profile });
try {
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', async (dialog) => {
    errors.push(dialog.message());
    await dialog.dismiss();
  });
  page.setDefaultTimeout(6000);
  await page.context().setOffline(true);
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.locator('#recent [data-a^="recent:"]').first().click();
  await page.locator('#grid').waitFor();
  await page.evaluate(() => {
    window.desktop.onDesktopRequest(() => { document.body.dataset.cliWake = 'yes'; });
  });
  const current = desktop('status');
  await page.waitForSelector('body[data-cli-wake="yes"]');
  assert.equal(current.connected, true);
  assert.equal(current.dirty, false);
  assert.equal(current.revision, source.revision);
  assert.equal(desktop().revision, current.revision);
  assert.equal(desktop('settings').autoUpdate, false);
  const preferences = {
    theme: 'light',
    autoDraft: false,
    autoUpdate: false,
    marks: false,
    follow: true,
    buildDetails: false,
    railWidth: 360,
    velocityHeight: 130,
    velocityShown: false,
    directory,
  };
  const settings = cli(['desktop', 'settings', '--ops', '-'], preferences);
  for (const [k, v] of Object.entries(preferences)) assert.equal(settings[k], v, k);
  assert.deepEqual(desktop('settings'), settings);
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
  const switches = async (marks: boolean, follow: boolean) => {
    for (const [key, value] of Object.entries({ show: marks, follow }))
      assert.equal(
        await page.locator('[data-cli="' + key + '"]').getAttribute('aria-checked'),
        String(value),
      );
  };
  await switches(false, true);
  // 音轨栏宽度写进 --rail，所有依赖它的区域跟着变。
  assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue('--rail')), '360px');
  assert.match(reject(['settings', '--ops', '-'], { railWidth: 1.5 }), /railWidth/);
  assert.match(reject(['settings', '--ops', '-'], { velocityHeight: 1000 }), /velocityHeight/);
  cli(['desktop', 'settings', '--ops', '-'], { marks: true, follow: false, buildDetails: true, railWidth: null, velocityHeight: 92, velocityShown: true, directory: null });
  await switches(true, false);
  assert.notEqual(desktop('settings').directory, directory);
  assert.equal(desktop('settings').railWidth, null);
  assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue('--rail')), '');
  assert.match(reject(['view', '--ops', '-'], {}), /revision/);
  const region = { track: 1, start: 0, end: 20 };
  const view = apply('view', current.revision, {
    ...region,
    page: 'write',
    select: 'notes',
    loop: true,
    zoom: 24,
    followPlayhead: false,
    cursor: 6,
  });
  assert.equal(view.track, 1);
  assert.deepEqual(view.range, [0, 20]);
  assert.deepEqual(view.loop, [0, 20]);
  assert.equal(view.z, 24);
  assert.equal(view.followPlayhead, false);
  assert.equal(view.cursor, 6);
  assert.deepEqual([...view.selected].sort(), firstNotes.map((n: { id: string }) => n.id).sort());
  const arrange = apply('view', view.revision, { ...region, page: 'arrange', select: 'clips' });
  assert.deepEqual(arrange.clips, [firstClip.id]);
  const folded = apply('view', arrange.revision, { fold: true, followPlayhead: true });
  assert.deepEqual(folded.folded, [...arrange.folded, '默认分组']);
  assert.equal(folded.followPlayhead, true);
  const group = page.locator('#trackList [data-a="fold:0"]').first();
  assert.equal(await group.getAttribute('aria-expanded'), 'false');
  const clear = apply('view', folded.revision, {
    page: 'fit',
    select: 'clear',
    loop: false,
    fold: false,
  });
  assert.equal(await group.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(clear.folded, arrange.folded);
  assert.deepEqual(clear.selected, []);
  assert.deepEqual(clear.clips, []);
  const change = [{ op: 'track.set', track: 1, name: 'unsaved' }];
  const edited = apply('edit', clear.revision, change);
  await page.locator('#cli-overlay .cli-rail').first().waitFor();
  const cliStatus = page.getByRole('button', { name: 'CLI 显示设置', exact: true });
  assert.equal(await cliStatus.innerText(), 'CLI');
  await cliStatus.and(page.locator('[data-state="done"]')).waitFor();
  assert.equal(await cliStatus.getAttribute('aria-description'), '已完成');
  assert.equal(await page.locator('#cli-overlay').innerText(), '');
  assert.equal(edited.dirty, true);
  assert.notEqual(edited.revision, current.revision);
  assert.equal(edited.undo.length, current.undo.length + 1);
  assert.equal(edited.redo.length, 0);
  assert.match(reject(['edit', '--revision', current.revision, '--ops', '-'], change), /版本/);
  assert.match(reject(['snapshot', '--revision', current.revision, '--out', snapshot]), /版本/);
  assert.ok(!existsSync(snapshot));
  assert.equal(desktop('status').revision, edited.revision);
  const saved = desktop('snapshot', '--revision', edited.revision, '--out', snapshot);
  assert.equal(saved.out, snapshot);
  const copy = cli(['inspect', snapshot, '--full']).project;
  assert.equal(copy.tracks[0].name, 'unsaved');
  assert.equal(copy.revision, edited.revision);
  assert.equal(desktop('status').dirty, true);
  assert.equal(disk(), original);
  const liveTrack = () =>
    page.evaluate(async () => {
      const { state } = await import(new URL('./session.js', location.href).href);
      return state.p.tracks[0].name;
    });
  const undo = desktop('undo', '--revision', edited.revision);
  assert.equal(undo.redo.length, 1);
  assert.equal(await liveTrack(), source.tracks[0].name);
  assert.match(reject(['redo', '--revision', edited.revision]), /版本/);
  const redo = desktop('redo', '--revision', undo.revision);
  assert.equal(redo.redo.length, 0);
  assert.equal(await liveTrack(), 'unsaved');
  const shortcuts = desktop('shortcuts');
  assert.ok(Array.isArray(shortcuts) && shortcuts.length);
  const guide = desktop('guide');
  assert.ok(guide.lessons.some((l: { id: string }) => l.id === 'first'));
  assert.ok(Array.isArray(guide.done));
  desktop('guide', '--lesson', 'first');
  await page.locator('#onboarding-layer[data-lesson="first"]').waitFor();
  assert.match(reject(['edit', '--revision', redo.revision, '--ops', '-'], change), /引导/);
  assert.equal(desktop('status').revision, redo.revision);
  assert.equal(desktop('settings').follow, false);
  assert.equal(desktop('settings').autoDraft, false);
  assert.ok(
    !cli(['drafts']).some(
      (draft: { id: string; revision: string }) =>
        draft.id === redo.id && draft.revision === redo.revision,
    ),
  );

  const opened = (name: string) =>
    page.waitForFunction((expected) => {
      const studio = document.getElementById('studio');
      return !studio.hidden && !studio.inert && document.getElementById('project').textContent.includes(expected);
    }, name);
  const outside = file('different-folder');
  mkdirSync(outside);
  const next = join(outside, 'new.rsn');
  const create = ['new', '--game', '26.1.2', '--name', 'CLI 自动打开', '--out', next];
  assert.equal(cli([...create, '--dry-run']).out, null);
  assert.ok(!existsSync(next));
  const newest = cli(create);
  const updated = cli(
    ['edit', next, '--in-place', '--revision', newest.revision, '--ops', '-'],
    [{ op: 'track.set', track: 1, name: 'CLI 已写入' }],
  );
  assert.equal(desktop('status').id, redo.id);
  await page.keyboard.press('Escape');
  await opened('CLI 自动打开');
  assert.equal(desktop('status').revision, updated.revision);
  assert.equal(await liveTrack(), 'CLI 已写入');
  assert.equal(desktop('settings').follow, false);
  const draft = cli(['drafts']).find((item: { id: string }) => item.id === redo.id);
  assert.equal(draft?.revision, redo.revision);
  const recovered = cli(['recover', redo.id, '--out', file('recovered-before-switch.rsn')]);
  assert.equal(cli(['inspect', recovered.out, '--full']).project.tracks[0].name, 'unsaved');
  assert.equal(desktop('status').revision, updated.revision);

  // Starting from reference audio is also a new project, even with follow off.
  const wav = file('原曲新建.wav');
  const imported = file('imported.rsn');
  cli(['export', song, '--start', '0', '--end', '10', '--out', wav]);
  const fromAudio = ['import', wav, '--game', '26.1.2', '--out', imported];
  cli([...fromAudio, '--dry-run']);
  assert.equal(desktop('status').revision, updated.revision);
  const audioDoc = cli(fromAudio);
  await opened('原曲新建');
  const openedAudio = desktop('status');
  assert.equal(openedAudio.revision, audioDoc.revision, JSON.stringify(openedAudio));
  const monitor = () => page.locator('.monitor [aria-pressed="true"]').getAttribute('data-a');
  assert.equal(await monitor(), 'mode:ref');
  const notes = [{ op: 'note.add', track: 1, t: 0, midi: 60, a: 0.8, articulation: 'natural' }];
  const write = cli(['edit', imported, '--revision', audioDoc.revision, '--in-place', '--ops', '-'], notes);
  assert.equal(write.missingRecordings[0].missing, 1);
  assert.equal(silentCount(write.diagnostics), 1);
  await page.waitForFunction(() => document.querySelector('[data-a="mode:mix"]')?.getAttribute('aria-pressed') === 'true');
  await page.locator('[data-a="mode:ref"]').click();
  const live = cli(['desktop', 'edit', '--revision', write.revision, '--ops', '-'], [{ ...notes[0], t: 4 }]);
  assert.equal(live.missingRecordings[0].missing, 2);
  assert.equal(silentCount(live.diagnostics), 2);
  assert.equal(desktop('status').diagnostics, undefined);
  assert.equal(await monitor(), 'mode:ref');

  await page.locator('#studio [data-a="home"]').click();
  await page.locator('#home').waitFor();
  cli(['new', '--game', '26.1.2', '--name', 'CLI 首页打开', '--out', join(outside, 'home.rsn')]);
  await opened('CLI 首页打开');
  assert.equal(desktop('settings').follow, false);
  const beforeFailure = desktop('status');
  const blockedDraft = file(`drafts/${beforeFailure.id}.rsn`);
  mkdirSync(blockedDraft);
  try {
    // Capture the expected alert in the renderer. Packaged Electron may also
    // dispatch it to a native dialog before Playwright can dismiss it.
    await page.evaluate(() => {
      const original = window.alert;
      window.alert = (message) => {
        window.alert = original;
        document.body.dataset.draftAlert = String(message);
      };
    });
    const failedSwitch = join(outside, 'failed-switch.rsn');
    cli(['new', '--game', '26.1.2', '--out', failedSwitch]);
    await page.waitForFunction(() => !!document.body.dataset.draftAlert);
    assert.match(await page.locator('body').getAttribute('data-draft-alert'), /^自动备份失败，请按 Ctrl\+S 保存工程/);
    await opened('CLI 首页打开');
    assert.equal(desktop('status').id, beforeFailure.id);
    assert.ok(existsSync(failedSwitch));
  } finally {
    rmdirSync(blockedDraft);
  }
  assert.equal(disk(), original);
  assert.deepEqual(errors, []);
  assert.deepEqual([...checked].sort(), [...readTable('cli/desktop.ts', 'allowed').keys()].sort());
  console.log('Desktop CLI session verified', checked.size, profile);
} finally {
  await app.close();
}
assert.equal(disk(), original);
