import { createHash } from 'node:crypto';
import history from './skill-history.json' with { type: 'json' };

// Installed Skills carry this manifest. Its hashes tell an untouched older copy, which is
// safe to replace, from one the user edited, which must be kept.
export const manifestFile = '.rsnote-skill.json';
export type SkillManifest = { name: string; fingerprint: string; files: Record<string, string> };
export type InstalledState = 'installed' | 'outdated' | 'conflict';

export const textHash = (text: string) =>
  createHash('sha256').update(text.replaceAll('\r\n', '\n')).digest('hex');

export function skillManifest(name: string, files: Record<string, string>): SkillManifest {
  const hashes = Object.fromEntries(Object.keys(files).sort().map((file) => [file, textHash(files[file])]));
  const fingerprint = textHash(Object.entries(hashes).map((pair) => pair.join(' ')).join('\n')).slice(0, 12);
  return { name, fingerprint, files: hashes };
}

/**
 * `read` returns a listed file's text, or undefined when it is absent or unreadable.
 * Without a manifest, only copies matching a committed version count as untouched.
 */
export function installedState(name: string, bundled: Record<string, string>,
  read: (file: string) => string | undefined, manifest?: unknown): InstalledState {
  const texts = Object.fromEntries(Object.keys(bundled).map((file) => [file, read(file)]));
  if (Object.entries(bundled).every(([file, text]) => texts[file] !== undefined && textHash(texts[file]) === textHash(text)))
    return 'installed';
  if (texts['SKILL.md'] === undefined) return 'conflict';
  const recorded = validManifest(manifest, name) ? manifest.files : undefined;
  const known = (file: string) => recorded ? [recorded[file]] : (history as Record<string, string[]>)[name + '/' + file] ?? [];
  const untouched = Object.entries(texts).every(([file, text]) =>
    text === undefined ? !recorded?.[file] : known(file).includes(textHash(text)));
  return untouched ? 'outdated' : 'conflict';
}

function validManifest(value: unknown, name: string): value is SkillManifest {
  const m = value as SkillManifest;
  return !!m && typeof m === 'object' && m.name === name && !!m.files && typeof m.files === 'object' &&
    Object.values(m.files).every((hash) => typeof hash === 'string');
}
