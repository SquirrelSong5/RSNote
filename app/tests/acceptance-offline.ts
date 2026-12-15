// Loaded only by source CLI subprocesses. The optional fixture serves previous
// public originals in memory so the production downloader still verifies and fills its own cache.
import { readFileSync } from 'node:fs';

type Original = { source: string; original: string };
const file = process.env.RSNOTE_ACCEPTANCE_RECORDINGS_FIXTURE;
const originals = new Map<string, string>(file
  ? (JSON.parse(readFileSync(file, 'utf8')) as Original[]).map(item => [item.source, item.original])
  : []);
globalThis.fetch = async input => {
  const url = input instanceof Request ? input.url : String(input);
  const encoded = originals.get(url);
  if (encoded === undefined) throw Error('RSNOTE_ACCEPTANCE_OFFLINE');
  return new Response(Buffer.from(encoded, 'base64'));
};
