import { launchElectron, pythonExecutable } from './headless.ts';
import { resolve, join } from 'node:path';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
const suites = process.argv.slice(2);
const python = pythonExecutable(suites);
mkdirSync('test-output/shots', { recursive: true });
for (const suite of suites.length ? suites : ['duration', 'workflow']) {
  const dir = mkdtempSync(resolve('test-output/run-'));
  const app = await launchElectron({ profile: dir });
  try {
    const page = await app.firstWindow();
    page.on('pageerror', (e) => console.error(e.stack));
    page.on('console', (m) => {
      if (m.type() === 'error') console.error(m.text().slice(0, 300));
    });
    await app.evaluate(({ dialog }, dir) => {
      dialog.showSaveDialog = async (_, opts) => ({
        filePath: dir + '/result.' + opts.filters[0].extensions[0],
      });
    }, dir);
    const port = await app.evaluate(({ app }) =>
      app.commandLine.getSwitchValue('remote-debugging-port'),
    );
    const { readFileSync } = await import('node:fs');
    const actual = +port || readFileSync(join(dir, 'DevToolsActivePort'), 'utf8').split('\n')[0];
    const endpoint = 'http://127.0.0.1:' + actual;
    console.log(suite, actual, dir);
    const proc = spawn(python, ['-u', 'tests/' + suite + '.py', '1440', '900', 'more', endpoint], {
      windowsHide: true,
      stdio: 'inherit',
      env: { ...process.env, RSNOTE_TEST_CDP: endpoint, RS_OUTPUT: dir, PYTHONIOENCODING: 'utf8' },
    });
    if ((await once(proc, 'exit'))[0] !== 0) process.exitCode = 1;
  } finally {
    await app.close();
  }
}
