// 本机最近的出错记录，只给「反馈问题」用。写入前已去掉路径，最多保留 20 条，不上传。
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { maxErrors, scrub, type FeedbackError } from '../domain/feedback.ts';

export const feedbackLogFile = (profile: string) => join(profile, 'feedback-log-v1.json');

export function readErrors(profile: string): FeedbackError[] {
  try {
    const rows = JSON.parse(readFileSync(feedbackLogFile(profile), 'utf8'));
    if (!Array.isArray(rows)) return [];
    return rows
      .filter(
        (r) =>
          r &&
          Number.isSafeInteger(r.time) &&
          typeof r.source === 'string' &&
          typeof r.where === 'string' &&
          typeof r.message === 'string',
      )
      .slice(-maxErrors);
  } catch {
    return [];
  }
}

// 记录失败不能影响原来的命令或窗口，所以吞掉所有错误。
export function recordError(profile: string, source: string, where: string, message: string) {
  try {
    const home = homedir();
    const row = {
      time: Date.now(),
      source: scrub(source, home).slice(0, 8),
      where: scrub(where, home).slice(0, 40),
      message: scrub(message, home),
    };
    if (!row.message) return;
    const rows = [...readErrors(profile), row].slice(-maxErrors);
    mkdirSync(profile, { recursive: true });
    const file = feedbackLogFile(profile);
    const tmp = file + '.' + process.pid + '.tmp';
    writeFileSync(tmp, JSON.stringify(rows), { mode: 0o600 });
    renameSync(tmp, file);
  } catch {
    /* ignore */
  }
}
