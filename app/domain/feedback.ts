// 「反馈问题」的内容：桌面和 CLI 生成同一份文字和同一个预填 Issue 链接。
// 只含版本、系统、芯片和可选的出错记录。不读工程，出错记录里的路径一律去掉。
export const issuesUrl = 'https://github.com/SquirrelSong5/RSNote/issues/new';

export const feedbackKinds = {
  install: { label: '装不上或打不开', template: 'install.yml' },
  broken: { label: '某一步用不了', template: 'broken.yml' },
  sound: { label: '听起来不像', template: 'sound.yml' },
  idea: { label: '建议', template: 'idea.yml' },
} as const;
export type FeedbackKind = keyof typeof feedbackKinds;
export const isFeedbackKind = (v: unknown): v is FeedbackKind =>
  typeof v === 'string' && Object.hasOwn(feedbackKinds, v);

export type FeedbackError = { time: number; source: string; where: string; message: string };
export type FeedbackInput = {
  version: string;
  platform: string;
  arch: string;
  system: string;
  source: '桌面' | '命令行';
  kind?: FeedbackKind;
  errors?: FeedbackError[];
};
export type FeedbackReport = {
  kind: FeedbackKind;
  title: string;
  environment: string;
  log: string;
  text: string;
  url: string;
};

export const maxErrors = 20;
const maxLine = 180;

// 去掉用户目录和其余绝对路径，压成一行并截短。
export function scrub(text: string, home = '') {
  let s = String(text ?? '');
  if (home && home.length > 2) s = s.split(home).join('~');
  return s
    .replace(/(?:file:\/\/\/?)?[A-Za-z]:[\\/][^\s'"`，。：:)）]*/g, '<路径>')
    .replace(/\\\\[^\s'"`，。]+/g, '<路径>')
    .replace(/(?<![\w.~])\/(?:Users|home|Volumes|private|var|tmp|mnt|opt|Applications)\/[^\s'"`，。：:)）]*/g, '<路径>')
    .replace(/~[\\/][^\s'"`，。：:)）]*/g, '<路径>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLine);
}

const osName = (platform: string) =>
  ({ win32: 'Windows', darwin: 'macOS', linux: 'Linux' })[platform] ?? platform;
export function chip(platform: string, arch: string) {
  if (platform === 'darwin') return arch === 'arm64' ? 'Apple 芯片' : 'Intel';
  return arch;
}
const stamp = (time: number) => {
  const d = new Date(time);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
};

export function feedbackReport(input: FeedbackInput): FeedbackReport {
  const kind = input.kind ?? 'broken';
  const { label, template } = feedbackKinds[kind];
  const environment = [
    `软件版本：${input.version || '未知'}`,
    `系统：${osName(input.platform)} ${input.system}`.trim(),
    `芯片：${chip(input.platform, input.arch)}`,
    `来自：${input.source}`,
  ].join('\n');
  const log = (input.errors ?? [])
    .slice(-maxErrors)
    .map((e) => `${stamp(e.time)} ${e.source} ${scrub(e.where)}：${scrub(e.message)}`)
    .join('\n');
  const title = `[${label}] `;
  const text = [
    `反馈类型：${label}`,
    '遇到了什么：（请用一句话写下来）',
    '',
    environment,
    ...(log ? ['', '最近的出错记录：', log] : []),
  ].join('\n');
  const query = new URLSearchParams({ template, title, environment });
  if (log) query.set('log', log);
  return { kind, title, environment, log, text, url: issuesUrl + '?' + query };
}
