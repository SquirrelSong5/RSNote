/** Project-local display data. Tracks are one-based, time is in ticks [start,end). */
export type ActivityNote = { track: number; t: number; d: number; k: number; midi: number };
export type CliActivity = {
  id: string;
  session?: string;
  command: string;
  status: 'running' | 'done' | 'failed' | 'timeout';
  startedAt: number;
  updatedAt: number;
  dryRun: boolean;
  inPlace: boolean;
  writtenCopy?: boolean;
  tracks: number[];
  start?: number;
  end?: number;
  side?: 'before' | 'after';
  before: ActivityNote[];
  after: ActivityNote[];
};
