export function isHostedDesktop(env: NodeJS.ProcessEnv) {
  return env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted';
}

export function requireHostedDesktop(suite: string) {
  if (!isHostedDesktop(process.env))
    throw Error(suite + ' 需要真实窗口，仅限一次性 GitHub 托管运行器。未启动，未验证。');
}
