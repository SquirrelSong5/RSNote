import type { RecordedPublicSound } from './recorded-public-sound.ts';

const source = 'https://cdn.freesound.org/previews/315/315705_4831592-hq.mp3';
const openStrings = 'https://cdn.freesound.org/previews/234/234738_3635427-hq.mp3';
export const strumSounds: RecordedPublicSound[] = [
  {
    key: 'recorded-acoustic-palm-muted-d',
    title: '原声吉他 · D 大三和弦掌闷扫弦',
    category: '弹拨',
    provider: 'spitefuloctopus · Acoustic Guitar D Major Chord Short',
    homepage: 'https://freesound.org/people/spitefuloctopus/sounds/315705/',
    license: 'CC0 1.0 · Freesound HQ MP3',
    revision: 'Freesound 315705 · 2015-07-11',
    licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    zones: [
      {
        root: 50,
        source,
        sha256: '279660732caaf30df1febd16829c352a067c36d90cc42d57317a8365db18af25',
        bytes: 18786,
        recordedDurationMs: 662,
        layer: { articulation: 'palm-muted-d-major', velocity: [0, 1], source },
      },
    ],
    gaps: ['MIDI 50 固定触发整条 D 大三和弦。只有一档，作者标注掌闷原奏。'],
  },
  {
    key: 'recorded-acoustic-open-strum',
    title: '原声吉他 · 六弦齐扫',
    category: '弹拨',
    provider: 'FenrirFangs · guitar strum.wav',
    homepage: 'https://freesound.org/people/FenrirFangs/sounds/234738/',
    license: 'CC0 1.0 · Freesound HQ MP3',
    revision: 'Freesound 234738 · 2014-04-24',
    licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    zones: [
      {
        root: 40,
        source: openStrings,
        sha256: 'a15742dd123d0ffd4895c8fcb4d57e2d19aae7bb5a58265db97239050587c7fa',
        bytes: 325071,
        recordedDurationMs: 14233,
        layer: { articulation: 'strum-all-strings', velocity: [0, 1], source: openStrings },
      },
    ],
    gaps: ['MIDI 40 固定触发。作者标注为六弦齐扫，弦组调弦和扫弦方向未确认。'],
  },
];
