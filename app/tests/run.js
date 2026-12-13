import { _electron } from 'playwright-core';
import { resolve, join } from 'node:path';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
mkdirSync('test-output/shots', { recursive: true });
for (const suite of process.argv.slice(2).length
  ? process.argv.slice(2)
  : ['duration', 'workflow']) {
  const dir = mkdtempSync(resolve('test-output/run-'));
  const app = await _electron.launch({
    args: ['.', '--user-data-dir=' + dir, '--remote-debugging-port=0'],
  });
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
    console.log(suite, actual, dir);
    const proc = spawn(
      'python',
      ['-u', 'tests/' + suite + '.py', '1440', '900', 'more', 'http://127.0.0.1:' + actual],
      { stdio: 'inherit', env: { ...process.env, RS_OUTPUT: dir, PYTHONIOENCODING: 'utf8' } },
    );
    if ((await once(proc, 'exit'))[0]) process.exitCode = 1;
  } finally {
    await app.close();
  }
}
