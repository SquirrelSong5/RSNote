import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchBrowser, launchElectron, pythonExecutable } from './headless.ts';
import { isHostedDesktop, requireHostedDesktop } from './isolated.ts';

test('desktop validation requires both GitHub Actions and a hosted runner', () => {
  assert.equal(isHostedDesktop({ GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted' }), true);
  assert.equal(isHostedDesktop({ RUNNER_ENVIRONMENT: 'github-hosted' }), false);
  assert.equal(isHostedDesktop({ GITHUB_ACTIONS: 'true' }), false);
  assert.equal(isHostedDesktop({ CI: 'true' }), false);
});

test('UI suites use the shared launcher', () => {
  for (const name of readdirSync(import.meta.dirname, { recursive: true, encoding: 'utf8' })) {
    if (!/\.[cm]?[jt]s$/.test(name) || ['headless.ts', 'headless.test.ts'].includes(name)) continue;
    const src = readFileSync(join(import.meta.dirname, name), 'utf8');
    assert.doesNotMatch(
      src,
      /['"](?:playwright(?:-core)?|@playwright\/test)['"]|headless:\s*false/,
      name,
    );
  }
});

test('local CI flag alone cannot enable native desktop tests', async () => {
  const env = process.env;
  try {
    process.env = { ...env, CI: 'true', GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'self-hosted' };
    assert.throws(() => requireHostedDesktop('WPF'), /未启动/);
    await assert.rejects(
      launchElectron({ executablePath: 'invalid', profile: 'invalid' }),
      /未启动/,
    );
    process.env.PWDEBUG = '1';
    await assert.rejects(launchBrowser(), /debug/);
  } finally {
    process.env = env;
  }
});

test('reject unreviewed Python entry points before launching the editor', () => {
  assert.throws(() => pythonExecutable(['duration', '../anything']), /Unknown Python suite/);
});
