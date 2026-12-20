import { iowaArchiveDurationMs, iowaArchiveEntry } from './sample-recordings-iowa.ts';
import { metaPianoDurationMs, metaPianoEntry } from './sample-recordings-meta.ts';

/** Longest recording, in ms, that a sample with this digest and source may hold. */
export function recordingDurationLimit(sha256: string, source: string) {
  if (iowaArchiveEntry(sha256, source)) return iowaArchiveDurationMs;
  if (metaPianoEntry(sha256, source)) return metaPianoDurationMs;
  return 15_000;
}
