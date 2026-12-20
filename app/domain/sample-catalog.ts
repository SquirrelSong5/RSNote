import { recordings } from './sample-recordings.ts';
import { p0Sounds } from './sample-recordings-p0.ts';
import { iowaSounds } from './sample-recordings-iowa.ts';
import { metaPianoSounds } from './sample-recordings-meta.ts';
import { strumSounds } from './sample-recordings-strums.ts';
import { p1Sounds } from './sample-recordings-p1.ts';
import { folkSounds } from './sample-recordings-folk.ts';
import { p1ExtraSounds } from './sample-recordings-p1-extra.ts';
import {
  recordedFilename,
  type RecordedPublicSound,
  type RecordedPublicZone,
} from './recorded-public-sound.ts';

const libraries = {
  tone: [
    'tonejs-instruments',
    'nbrosowsky/tonejs-instruments',
    '622c2f1c32c8cfce4158ddc3eb26e518ddef37e5',
  ],
  vsco: ['VSCO 2 CE', 'sgossner/VSCO-2-CE', '440300901dfe9275fd84e0b7763af1f8443ae62e'],
  vcsl: ['VCSL', 'sgossner/VCSL', 'c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e'],
};

export type PublicZone = Pick<RecordedPublicZone, 'root' | 'source' | 'sha256'> &
  Partial<Pick<RecordedPublicZone, 'bytes' | 'layer' | 'recordedDurationMs'>>;
export type PublicSound = {
  key: string;
  title: string;
  category: string;
  provider: string;
  pitch: string;
  source: string;
  file: string;
  homepage: string;
  license: string;
  sha256: string;
  zones?: PublicZone[];
  unpitched?: boolean;
  revision?: string;
  licenseUrl?: string;
  gaps?: string[];
  requireRoots?: boolean;
  recommended?: boolean;
};

const names = 'C C♯ D D♯ E F F♯ G G♯ A A♯ B'.split(' ');
export const legacyPublicSounds: PublicSound[] = recordings.map(
  ([key, title, category, library, path, rows]) => {
    const [provider, repo, revision] = libraries[library];
    const homepage = 'https://github.com/' + repo + '/tree/' + revision;
    const license =
      library === 'tone'
        ? 'nbrosowsky / tonejs-instruments · CC BY 3.0 · https://creativecommons.org/licenses/by/3.0/'
        : 'Versilian Studios / ' +
          provider +
          ' · CC0 1.0 · https://creativecommons.org/publicdomain/zero/1.0/';
    const entries = rows.map(([root, name, sha256], index) => {
      // Retain the exact URLs of the original VCSL files for offline upgrades.
      const base =
        library === 'vcsl' && key !== 'saxophone' && index === 0
          ? 'https://cdn.jsdelivr.net/gh/' + repo + '@' + revision + '/'
          : 'https://raw.githubusercontent.com/' + repo + '/' + revision + '/';
      return {
        root,
        sha256,
        source: base + (path + name).split('/').map(encodeURIComponent).join('/'),
      };
    });
    const { root, sha256, source } = entries[0];
    return {
      key,
      title,
      category,
      provider,
      homepage,
      license,
      source,
      sha256,
      file: library === 'tone' ? key + '-Fs4.ogg' : key + '.wav',
      pitch: root === null ? '非定音' : names[root % 12] + (Math.floor(root / 12) - 1),
      ...(root === null ? { unpitched: true } : { zones: entries.sort((a, b) => a.root - b.root) }),
    };
  },
);

export function publicRecording(item: RecordedPublicSound): PublicSound {
  const { root, source, sha256 } = item.zones[0];
  return {
    ...item,
    source,
    sha256,
    file: recordedFilename(source),
    pitch: names[root % 12] + (Math.floor(root / 12) - 1),
  };
}

export const publicSounds: PublicSound[] = [
  ...legacyPublicSounds,
  ...p0Sounds.map(publicRecording),
  ...metaPianoSounds.map(publicRecording),
  ...iowaSounds.map(publicRecording),
  ...strumSounds.map(publicRecording),
  ...p1Sounds.map(publicRecording),
  ...folkSounds.map(publicRecording),
  ...p1ExtraSounds.map(publicRecording),
];

// New pickers start here unless the slot already uses another public sound.
export const recommendedPublicSound = publicSounds.find((item) => item.recommended)!;

export function normalizePublicSound(key: string, data: Float32Array) {
  if (!key?.startsWith('vsco-') && !key?.startsWith('vcsl-') && key !== 'saxophone') return;
  let peak = 0;
  for (const x of data) peak = Math.max(peak, Math.abs(x));
  if (!Number.isFinite(peak) || !peak) throw Error('公共音色采样无效或静音');
  const gain = 0.7 / peak;
  for (let i = 0; i < data.length; i++) data[i] *= gain;
}
