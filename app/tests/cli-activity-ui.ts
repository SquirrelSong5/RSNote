// npm run compile && node tests/cli-activity-ui.ts. Isolated, hidden Electron and real CLI.
import { launchElectron } from './headless.ts';
import { execFileSync, spawn } from 'node:child_process';
import { join, resolve } from 'node:path';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { registerProject } from '../native/library.js';

mkdirSync('test-output', { recursive: true });
const profile = mkdtempSync(resolve('test-output/cli-activity-'));
console.log(profile);
const song = join(profile, 'song.rsn'),
  other = join(profile, 'other.rsn');
let session = 'anonymous-test';
const packed = process.env.RSNOTE_TEST_CLI;
const exe = packed || process.execPath;
const entry = packed ? [] : ['cli/main.js'];
const cliEnv = (directory = profile) => ({
  ...process.env,
  RSNOTE_PROFILE: directory,
  RSNOTE_SESSION: session,
});
function runFor(directory: string, args: string[]) {
  const data = execFileSync(exe, [...entry, ...args, '--json'], {
    windowsHide: true,
    encoding: 'utf8',
    stdio: 'pipe',
    env: cliEnv(directory),
  });
  return JSON.parse(data);
}
const run = (...args: string[]) => runFor(profile, args);
async function withRunningEdit(
  check: (child: ReturnType<typeof spawn>) => Promise<void>,
  expected: number | null,
) {
  const child = spawn(exe, [...entry, 'edit', song, '--ops', '-', '--dry-run', '--json'], {
    windowsHide: true,
    env: cliEnv(),
  });
  let stderr = '';
  child.on('error', (error) => (stderr += error.message));
  child.stderr.setEncoding('utf8').on('data', (data) => (stderr += data));
  child.stdout.resume();
  const closed = new Promise<number | null>((resolve) => child.once('close', resolve));
  try {
    await check(child);
    assert.equal(await closed, expected, stderr);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await closed;
  }
}
writeFileSync(
  join(profile, 'preferences.json'),
  JSON.stringify({ directory: profile, auto: false }),
);
runFor(join(profile, 'fixture-config'), [
  'new',
  '--game',
  '26.1.2',
  '--template',
  'sample',
  '--out',
  other,
]);
const original = readFileSync(other, 'utf8');
writeFileSync(song, original);
await registerProject(profile, song, JSON.parse(original).project.name);
const app = await launchElectron({ profile });
try {
  const page = await app.firstWindow(),
    errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', async (e) => {
    errors.push(e.message());
    await e.dismiss();
  });
  page.setDefaultTimeout(5500);
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.context().setOffline(true);
  await page.locator('#recent [data-a^="recent:"]').first().click();
  await page.locator('#grid').waitFor();
  const status = page.getByRole('button', { name: 'CLI 显示设置', exact: true }),
    panel = page.locator('#cli-panel');
  const shot = (name: string) => page.screenshot({ path: join(profile, name + '.png') });
  const footer = page.locator('#studio footer');
  const footerShot = (name: string) =>
    footer.screenshot({ path: join(profile, `footer-${name}.png`) });
  const statusStyles = () =>
    status.evaluate(async (el) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      const light = getComputedStyle(el, '::before');
      await Promise.allSettled(
        el
          .getAnimations()
          .filter((a) => a instanceof CSSTransition)
          .map((a) => a.finished),
      );
      const textBounds = (node: Element) => {
        const range = new Range();
        range.selectNodeContents(node);
        return range.getBoundingClientRect();
      };
      const adjacent = el.parentElement.querySelector('.status');
      return {
        bounds: { x, y, width, height },
        font: [style.fontSize, style.lineHeight, style.fontFamily],
        adjacentFont: ['fontSize', 'lineHeight', 'fontFamily'].map((name) =>
          Reflect.get(getComputedStyle(adjacent), name),
        ),
        baselineOffset: textBounds(el).bottom - textBounds(adjacent).bottom,
        background: style.backgroundColor,
        border: style.borderTopWidth,
        shadow: style.boxShadow,
        textColor: style.color,
        lampColor: light.backgroundColor,
        lampAnimation: light.animationName,
      };
    });
  const statusIs = async (state: string, description: string) => {
    await status.and(page.locator(`[data-state="${state}"]`)).waitFor();
    assert.equal(await status.getAttribute('aria-description'), description);
  };
  await page.mouse.move(0, 0);
  await statusIs('idle', '就绪');
  assert.equal(await status.textContent(), 'CLI');
  assert.equal(await status.locator('svg').count(), 0);
  const idle = await statusStyles();
  assert.deepEqual(idle.font, idle.adjacentFont);
  assert.equal(idle.baselineOffset, 0);
  assert.deepEqual(
    [idle.background, idle.border, idle.shadow],
    ['rgba(0, 0, 0, 0)', '0px', 'none'],
  );
  await footerShot('dark-idle');
  const theme = page.locator('#studio header .theme-switch');
  await theme.click();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
  await statusIs('idle', '就绪');
  const lightIdle = await statusStyles();
  await footerShot('light-idle');
  await status.hover();
  const hint = page.getByRole('tooltip').filter({ hasText: 'CLI 就绪' });
  await hint.waitFor();
  assert.notEqual((await statusStyles()).background, idle.background);

  await withRunningEdit(async (child) => {
    await statusIs('running', '执行中');
    await page.getByRole('tooltip').filter({ hasText: 'CLI 执行中' }).waitFor();
    await page.mouse.move(0, 0);
    const running = await statusStyles();
    assert.deepEqual(running.bounds, idle.bounds);
    assert.notEqual(running.lampColor, lightIdle.lampColor);
    assert.equal(running.lampAnimation, 'cli-glow');
    await footerShot('light-running');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const reduced = await statusStyles();
    assert.equal(reduced.lampAnimation, 'none');
    assert.equal(reduced.lampColor, running.lampColor);
    assert.deepEqual(reduced.bounds, idle.bounds);
    await footerShot('light-running-reduced');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await theme.click();
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
    await footerShot('dark-running');
    child.stdin.end('[{"op":"note.add","track":1,"t":20,"midi":68}]');
  }, 0);
  await statusIs('done', '已完成');
  const done = await statusStyles();
  assert.deepEqual(done.bounds, idle.bounds);
  assert.notEqual(done.lampColor, idle.lampColor);
  await footerShot('dark-done');
  await theme.click();
  await statusIs('done', '已完成');
  assert.notEqual((await statusStyles()).lampColor, lightIdle.lampColor);
  await footerShot('light-done');

  assert.throws(() => run('inspect', song, '--track', '999'), { status: 1 });
  await statusIs('failed', '失败');
  const failed = await statusStyles();
  assert.deepEqual(failed.bounds, idle.bounds);
  assert.notEqual(failed.lampColor, lightIdle.lampColor);
  assert.equal(failed.textColor, failed.lampColor);
  await footerShot('light-failed');
  await theme.click();
  await statusIs('failed', '失败');
  await footerShot('dark-failed');
  await withRunningEdit(async (child) => {
    await statusIs('running', '执行中');
    assert.ok(child.kill());
  }, null);
  await statusIs('timeout', '已中断');
  assert.deepEqual((await statusStyles()).bounds, idle.bounds);
  await footerShot('dark-interrupted');
  await theme.click();
  await statusIs('timeout', '已中断');
  await footerShot('light-interrupted');
  await status.press('Enter');
  assert.equal(await status.getAttribute('aria-expanded'), 'true');
  assert.ok(
    await panel
      .getByRole('switch', { name: '显示操作标记' })
      .evaluate((el) => el === document.activeElement),
  );
  await page.keyboard.press('Tab');
  assert.ok(
    await panel
      .getByRole('switch', { name: '跟随视图' })
      .evaluate((el) => el === document.activeElement),
  );
  await page.keyboard.press('Escape');
  assert.equal(await status.getAttribute('aria-expanded'), 'false');
  assert.ok(
    await status.evaluate((el) => el === document.activeElement && el.matches(':focus-visible')),
  );
  await page.getByRole('tooltip').filter({ hasText: 'CLI 已中断' }).waitFor();
  await footerShot('light-keyboard-focus');
  console.log('CLI footer geometry', idle.bounds, 'font and line height', idle.font.slice(0, 2));

  const inspect = (start: number, end: number) =>
    run('inspect', song, '--track', '1', '--start', String(start), '--end', String(end));
  inspect(0, 20);
  await page.locator('.cli-scope').first().waitFor();
  await shot('read');
  inspect(6, 7);
  await page.locator('.cli-pin').waitFor();
  const hit = page.locator('.cli-hit').first(),
    note = page.locator('#grid [data-track="0"][data-tick="6"]').first();
  const a = await hit.boundingBox(),
    b = await note.boundingBox();
  assert.ok(a && b && Math.abs(a.x - b.x) < 4 && Math.abs(a.y - b.y) < 4, JSON.stringify({ a, b }));
  assert.equal(await hit.evaluate((el) => getComputedStyle(el).pointerEvents), 'none');
  await shot('note');
  await status.click();
  await panel.locator('[data-cli=show]').click();
  await hit.waitFor({ state: 'detached' });
  await panel.locator('[data-cli=show]').click();
  await panel.locator('[data-cli=follow]').click();
  await page.keyboard.press('Escape');
  assert.ok(await panel.isHidden());
  const viewport = () =>
    page.evaluate(async () => {
      const { state: s } = await import(new URL('./session.js', location.href).href);
      return {
        scroll: s.scroll,
        focus: s.focus,
        cursor: s.cursor,
        selected: s.selected,
        dirty: s.dirty,
      };
    });
  const start = await viewport();
  inspect(110, 120);
  await page.waitForFunction(() => !document.querySelector('#cli-overlay .cli-pin'));
  await page.waitForTimeout(650);
  const moved = await viewport();
  assert.ok(moved.scroll > start.scroll, JSON.stringify({ start, moved }));
  assert.deepEqual({ ...moved, scroll: start.scroll }, start);
  await page.locator('#grid').dispatchEvent('wheel', { deltaY: 40, bubbles: true });
  assert.equal(await panel.locator('[data-cli=follow]').getAttribute('aria-checked'), 'false');
  inspect(6, 7);
  await page.waitForTimeout(520);
  assert.equal((await viewport()).scroll, moved.scroll);
  await status.click();
  await panel.locator('[data-cli=follow]').press('Space');
  assert.equal(await panel.locator('[data-cli=follow]').getAttribute('aria-checked'), 'true');
  await page.keyboard.press('Escape');
  run(
    'propose',
    song,
    '--track',
    '1',
    '--start',
    '6',
    '--end',
    '7',
    '--shift',
    '2',
    '--out',
    join(profile, 'take.rsnp'),
  );
  await page.locator('.preview .cli-hit').first().waitFor();
  assert.equal(await page.locator('#cli-overlay').innerText(), '');
  await statusIs('done', '已完成');
  await shot('changes');
  run('inspect', other, '--track', '2', '--start', '1', '--end', '20');
  await page.waitForTimeout(520);
  await status.click();
  const txt = await panel.innerText();
  assert.ok(
    !txt.includes('anonymous-test') && !txt.includes(profile) && !txt.includes('0.1 秒至2.0 秒'),
    txt,
  );
  assert.equal(await panel.locator('button').count(), 2);
  assert.deepEqual(await panel.getByRole('switch').allTextContents(), ['显示操作标记', '跟随视图']);
  assert.equal(txt.replace(/\s/g, ''), '显示操作标记跟随视图');
  const locked = await viewport();
  session = 'other-session';
  inspect(110, 120);
  await page.waitForFunction(async () => {
    const { state: s } = await import(new URL('./session.js', location.href).href);
    return new Set((await window.desktop.cliActivity(s.p.id)).map((a) => a.session)).size >= 2;
  });
  await page.waitForTimeout(520);
  assert.equal((await viewport()).scroll, locked.scroll);
  assert.ok(await page.locator('.preview .cli-hit').first().isVisible());
  await shot('switches');
  await page.setViewportSize({ width: 390, height: 670 });
  await shot('narrow');
  assert.ok(
    await status.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return (
        r.right <= document.documentElement.clientWidth &&
        r.left >= document.documentElement.clientWidth - 54 &&
        r.bottom <= document.documentElement.clientHeight &&
        el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
      );
    }),
    'CLI must remain fully visible and clickable at the lower right',
  );
  assert.ok(
    await panel.evaluate(
      (el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth,
    ),
  );
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1200, height: 800 });
  session = 'anonymous-test';
  inspect(110, 120);
  await page.waitForFunction(async () => {
    const { state: s } = await import(new URL('./session.js', location.href).href);
    return s.scroll > 300;
  });
  // Without a session each completed process must immediately yield to the next.
  await page.locator('#grid').dispatchEvent('wheel', { deltaY: 20, bubbles: true });
  session = '';
  inspect(6, 7);
  await page.waitForTimeout(650);
  await status.press('Enter');
  await panel.locator('[data-cli=follow]').press('Space');
  await page.keyboard.press('Escape');
  await page.locator('.cli-pin').waitFor();
  inspect(110, 120);
  await page.waitForFunction(async () => {
    const { state: s } = await import(new URL('./session.js', location.href).href);
    return s.scroll > 300;
  });
  const far = await viewport();
  await page.evaluate(async () => {
    const { state } = await import(new URL('./session.js', location.href).href);
    state.dirty = true;
  });
  inspect(6, 7);
  await page.waitForTimeout(600);
  assert.equal((await viewport()).scroll, far.scroll);
  assert.ok(!(await page.locator('.cli-pin').count()));
  assert.equal(readFileSync(song, 'utf8'), original);
  assert.deepEqual(errors, []);
  console.log('Activity UI verified');
} finally {
  await app.close();
}
