import type { RecordedPublicSound } from './recorded-public-sound.ts';

// The shared catalog accepts direct, independently decodable recording URLs.
// The folk ledger uses compressed previews and archive members; those are
// acquired through samples fetch or imported as verified recording packs.
export const folkSounds: RecordedPublicSound[] = [];
