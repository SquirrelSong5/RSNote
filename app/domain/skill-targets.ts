// Roots are relative to the user home. Only the native process resolves overrides.
// See docs/命令行.md for each agent's discovery rules.
export type SkillTarget = { name: string; root: string; icon: string; env?: string };
export const skillTargets: Record<string, SkillTarget> = {
  agents: { name: '通用', root: '.agents', icon: '' },
  claude: { name: 'Claude Code', root: '.claude', icon: 'claude', env: 'CLAUDE_CONFIG_DIR' },
  codex: { name: 'Codex', root: '.codex', icon: 'codex', env: 'CODEX_HOME' },
  cursor: { name: 'Cursor', root: '.cursor', icon: 'cursor' },
  opencode: { name: 'OpenCode', root: '.config/opencode', icon: 'opencode' },
  qoder: { name: 'Qoder CLI', root: '.qoder', icon: 'qoder' },
  kimi: { name: 'Kimi CLI', root: '.kimi', icon: 'kimi' },
  dsh: { name: 'DeepSeek Harness', root: '.dsh', icon: 'deepseek', env: 'DSH_HOME' },
  gemini: { name: 'Gemini CLI', root: '.gemini', icon: 'gemini' },
  copilot: { name: 'GitHub Copilot CLI', root: '.copilot', icon: 'githubcopilot' },
  'kimi-code': { name: 'Kimi Code CLI', root: '.kimi-code', icon: 'kimi', env: 'KIMI_CODE_HOME' },
  antigravity: { name: 'Antigravity', root: '.gemini/config', icon: 'antigravity' },
  cline: { name: 'Cline', root: '.cline', icon: 'cline' },
  codebuddy: { name: 'CodeBuddy', root: '.codebuddy', icon: 'codebuddy' },
  grok: { name: 'Grok Build', root: '.grok', icon: 'grok' },
  hermes: { name: 'Hermes Agent', root: '.hermes', icon: 'hermesagent' },
  kiro: { name: 'Kiro CLI', root: '.kiro', icon: 'kiro' },
  vibe: { name: 'Mistral Vibe', root: '.vibe', icon: 'mistral' },
  openclaw: { name: 'OpenClaw', root: '.openclaw', icon: 'openclaw' },
  qwen: { name: 'Qwen Code', root: '.qwen', icon: 'qwen' },
  amp: { name: 'Amp', root: '.agents', icon: 'amp' },
  goose: { name: 'Goose', root: '.agents', icon: 'goose' },
  kilo: { name: 'Kilo Code', root: '.agents', icon: 'kilocode' },
  pi: { name: 'Pi', root: '.agents', icon: 'pi' },
};
