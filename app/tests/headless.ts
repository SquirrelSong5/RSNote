import { _electron, chromium, type Page, type Browser } from 'playwright-core';
import {
  existsSync,
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import childProcess from 'node:child_process';
import { stripTypeScriptTypes } from 'node:module';
import { skillTargets } from '../domain/skill-targets.ts';
import { skillPaths } from '../native/skill-files.ts';
import { requireHostedDesktop } from './isolated.ts';

function checkEnvironment() {
  // PWDEBUG can override an explicit headless:true in Playwright.
  if (
    Object.keys(process.env).some(
      (k) =>
        /^(npm_(config_|package_config_)?)?(pwdebug|pw_test_connect_ws_endpoint|selenium_remote_url)$/i.test(
          k,
        ) && process.env[k],
    )
  )
    throw Error('Clear Playwright debug and remote overrides before running headless tests.');
}

// An unconfigured WindowsApps alias can open the Store instead of Python.
export function pythonExecutable(suites: string[]) {
  if (suites.some((suite) => !['duration', 'workflow'].includes(suite)))
    throw Error('Unknown Python suite');
  if (process.platform !== 'win32') return process.env.RSNOTE_TEST_PYTHON || 'python';
  const configured = process.env.RSNOTE_TEST_PYTHON;
  const paths = configured
    ? [configured]
    : (process.env.PATH || '').split(delimiter).map((dir) => join(dir, 'python.exe'));
  const exe = paths.find(
    (p) => isAbsolute(p) && !/[\\/]WindowsApps[\\/]/i.test(p) && existsSync(p),
  );
  if (!exe) throw Error('Set RSNOTE_TEST_PYTHON to a Python executable outside WindowsApps.');
  return exe;
}

function isolateClipboard() {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
  for (const name of ['copy', 'cut', 'paste'])
    document.addEventListener(name, (e) => e.preventDefault(), true);
}
async function protect(page: Page) {
  // A persistent listener keeps Playwright's chooser interception enabled even
  // between individual waitForEvent calls. The tests still supply the files.
  page.on('filechooser', () => {});
  await page.addInitScript(isolateClipboard);
  await page.evaluate(isolateClipboard);
  return page;
}

export async function launchBrowser(fileAccess = false) {
  checkEnvironment();
  const executablePath = process.env.RSNOTE_TEST_CHROME;
  const browser = await chromium.launch({
    executablePath,
    chromiumSandbox: true,
    channel: fileAccess && !executablePath ? 'chrome' : undefined,
    headless: true,
    args: [
      '--mute-audio',
      '--noerrdialogs',
      ...(fileAccess ? ['--allow-file-access-from-files'] : []),
    ],
  });
  return {
    newPage: async (options?: Parameters<Browser['newPage']>[0]) =>
      protect(await browser.newPage(options)),
    close: () => browser.close(),
  };
}

export function useTestMedia(profile: string) {
  const media = process.env.RSNOTE_TEST_MEDIA;
  if (!media || !isAbsolute(media))
    throw Error('请指定独立测试素材 RSNOTE_TEST_MEDIA 的绝对路径。');
  copyFileSync(media, join(profile, 'media.json'));
}

// No test flags, preload or code paths in the shipping application. Only copy
// compiled sources from the requested build, never its .local or user profile.
function hiddenBuild(source: string) {
  const manifest = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8'));
  if (!['.build/native/main.js', 'native/main.js'].includes(manifest.main))
    throw Error('Unexpected test entry');
  const root = resolve(source, dirname(manifest.main), '..');
  const main = readFileSync(join(root, 'native/main.js'), 'utf8');
  const needle = "from 'electron'";
  if (main.split(needle).length !== 2)
    throw Error('Review the hidden Electron adapter before running this build.');
  mkdirSync('test-output', { recursive: true });
  const dir = mkdtempSync(resolve('test-output/hidden-'));
  for (const part of ['native', 'ui', 'domain', 'cli'])
    cpSync(join(root, part), join(dir, part), { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ ...manifest, main: 'native/main.js' }));
  for (const file of skillPaths) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    copyFileSync(file, join(dir, file));
  }
  const adapter = readFileSync(join(import.meta.dirname, 'hidden-main.ts'), 'utf8');
  writeFileSync(join(dir, 'native/hidden-main.js'), stripTypeScriptTypes(adapter));
  writeFileSync(join(dir, 'native/main.js'), main.replace(needle, "from './hidden-main.js'"));
  if (process.env.RSNOTE_TEST_MEDIA) {
    mkdirSync(join(dir, '.local'));
    useTestMedia(join(dir, '.local'));
  }
  return dir;
}

// Playwright 1.66 launches Electron via cmd.exe on Windows without windowsHide.
// Limit the override to the launch and its marked shell. Restore on every exit.
let launching = false;
async function start(options: Parameters<typeof _electron.launch>[0]) {
  if (process.platform !== 'win32') return _electron.launch(options);
  if (launching) throw Error('Launch Electron tests sequentially in one Node process.');
  launching = true;
  const spawn = childProcess.spawn;
  childProcess.spawn = new Proxy(spawn, {
    apply(target, self, args) {
      const opts = args[2];
      if (opts?.shell && opts.env?.RSNOTE_PROFILE === options.env.RSNOTE_PROFILE)
        args[2] = { ...opts, windowsHide: true };
      return Reflect.apply(target, self, args);
    },
  });
  try {
    return await _electron.launch(options);
  } finally {
    childProcess.spawn = spawn;
    launching = false;
  }
}

export async function launchElectron({
  profile,
  source = '.',
  executablePath,
  timeout,
}: {
  profile: string;
  source?: string;
  executablePath?: string;
  timeout?: number;
}) {
  checkEnvironment();
  if (process.env.ELECTRON_OVERRIDE_DIST_PATH)
    throw Error('Use the project Electron dependency for tests.');
  if (executablePath || process.platform === 'darwin')
    requireHostedDesktop(executablePath ? '打包版 Electron' : 'macOS Electron Dock');
  if (!profile || !isAbsolute(profile) || (process.platform === 'win32' && /[%!]/.test(profile)))
    throw Error('Expected an absolute temporary Electron profile');
  const packagedWindows = process.platform === 'win32' && !!executablePath;
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    RSNOTE_PROFILE: profile,
  };
  // The installed Windows client needs the runner's Windows shell folders.
  // Its Electron data and explicit Skill directories still use the test profile.
  if (!packagedWindows) {
    env.HOME = profile;
    env.USERPROFILE = profile;
  }
  for (const { env: key } of Object.values(skillTargets))
    if (key) env[key] = join(profile, key === 'CODEX_HOME' ? 'codex' : key);
  const dir = executablePath ? [] : [hiddenBuild(source)];
  const app = await start({
    executablePath,
    env,
    timeout,
    args: [
      ...dir,
      '--user-data-dir=' + profile,
      '--mute-audio',
      '--noerrdialogs',
      ...(!packagedWindows ? ['--disable-breakpad'] : []),
    ],
  });
  try {
    const page = await app.firstWindow();
    await page.waitForLoadState('domcontentloaded');
    await protect(page);
    if (
      !executablePath &&
      !(await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().every(
          (w) => !w.isVisible() && w.webContents.isOffscreen() && w.webContents.isAudioMuted(),
        ),
      ))
    )
      throw Error('Expected hidden, muted Electron windows');
    return app;
  } catch (error) {
    await app.close();
    throw error;
  }
}

// 「放进游戏」默认只显示首屏。检查布线、预览、材料或调音的测试显式打开「进阶」，
// 与用户点过一次「进阶」后的状态相同。
export async function structureAdvanced(page: Page) {
  const open = () => localStorage.setItem('rsnote-structure-advanced', 'on');
  await page.addInitScript(open);
  // A blank page has no storage yet; the init script covers its first load.
  await page.evaluate(open).catch(() => {});
}

/** 版本框一开始是空的：搜出一个版本并选中。没有版本框时什么都不做。 */
export async function pickVersion(page: Page, version = '26.1.2') {
  if (!(await page.isVisible('#version-pick'))) return;
  await page.fill('#version-pick', version);
  await page.click(`#game [data-choice="${version}"]`);
}

/** 「让 AI 帮忙」默认只列出找到的助手，测试要用别的就先点「更多」。 */
export async function showAllTargets(page: Page) {
  if (await page.isVisible('.skill-more')) await page.click('.skill-more');
}

/** 等软件自己的提示框，核对文字后点掉。answer 为 false 时点「取消」。 */
export async function answerAsk(page: Page, text: RegExp, answer = true) {
  const box = page.locator('dialog.ask[open]');
  await box.waitFor();
  const said = await box.innerText();
  if (!text.test(said)) throw Error('提示框写的是「' + said + '」');
  await box.locator('button').nth(answer ? -1 : 0).click();
  await box.waitFor({ state: 'detached' });
}
