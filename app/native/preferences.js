import { join, isAbsolute, extname } from 'node:path';
import { readFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { atomic } from './storage.js';
import { validId } from '../domain/validate.js';

// 音轨栏宽度：正整数像素，null 表示默认宽度。
const railWidth = (value) => value === null || (Number.isInteger(value) && value > 0 && value <= 10000);

// 力度栏高度，单位像素。
const velocityHeight = (value) => Number.isInteger(value) && value >= 44 && value <= 260;

export class Preferences {
  constructor(profile, documents) {
    this.path = join(profile, 'preferences.json');
    this.documents = documents;
    this.locations = join(profile, 'locations');
    let saved;
    try {
      saved = JSON.parse(readFileSync(this.path, 'utf8'));
    } catch {}
    this.settings = {
      directory:
        typeof saved?.directory === 'string' && isAbsolute(saved.directory)
          ? saved.directory
          : documents,
      auto: saved?.auto !== false,
      buildDetails: saved?.buildDetails !== false,
      railWidth: railWidth(saved?.railWidth) ? saved.railWidth : null,
      velocityHeight: velocityHeight(saved?.velocityHeight) ? saved.velocityHeight : 92,
      velocityShown: saved?.velocityShown !== false,
    };
  }
  async change(patch) {
    const next = { ...this.settings, ...patch };
    if (
      !isAbsolute(next.directory) ||
      typeof next.auto !== 'boolean' ||
      typeof next.buildDetails !== 'boolean' ||
      typeof next.velocityShown !== 'boolean' ||
      !velocityHeight(next.velocityHeight) ||
      !railWidth(next.railWidth)
    )
      throw Error('设置无效');
    await atomic(this.path, JSON.stringify(next));
    this.settings = next;
  }
  async remember(id, path, binding) {
    if (
      !validId(id) ||
      typeof path !== 'string' ||
      !isAbsolute(path) ||
      !['.rsn', '.bak'].includes(extname(path).toLowerCase())
    )
      return;
    await atomic(join(this.locations, id + '.json'), JSON.stringify(binding ?? path));
  }
  binding(id) {
    if (!validId(id)) return;
    try {
      const path = JSON.parse(readFileSync(join(this.locations, id + '.json'), 'utf8'));
      const link = typeof path === 'string' ? { path } : path;
      if (
        isAbsolute(link.path) &&
        /\.rsn(\.bak)?$/i.test(link.path) &&
        (!link.digest ||
          (validId(link.fileId) && validId(link.revision) && /^[0-9a-f]{64}$/.test(link.digest)))
      )
        return link;
    } catch {}
  }
  async locate(id) {
    try {
      const path = this.binding(id)?.path;
      if (path && (await stat(path)).isFile()) return path;
    } catch {}
  }
}
