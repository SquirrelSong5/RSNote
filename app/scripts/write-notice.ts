// 按 domain/sound-credits.ts 的许可字段重写 licenses/NOTICE.txt 的音色段落。
// 用法：在 app 下 node scripts/write-notice.ts；tests/sound-credits.test.ts 检查文件与生成结果一致。
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { withNoticeSection } from '../domain/project-credits.ts';

const file = join(import.meta.dirname, '..', 'licenses', 'NOTICE.txt');
writeFileSync(file, withNoticeSection(readFileSync(file, 'utf8')));
console.log('已更新 ' + file);
