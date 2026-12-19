import { health, type Score } from './adapt.ts';
import { missingRecordingNotes } from './recording-layers.ts';
import { heard } from './score.js';
import { trackSounds, type SoundIssue } from './sound-plan.ts';

type Finding = ReturnType<typeof health>['issues'][number];
type OutputProblem = Pick<SoundIssue, 'code' | 't' | 'noteId'> & { count: number; track?: number; message: string; fix?: string };
/** Notes of one track that neither the game output nor the in-app preview will play. */
export type SilentTrack = {
  track: number;
  name?: string;
  notes: number;
  causes: Record<string, number>;
  t: number;
  noteId: string;
  message: string;
};
interface Diagnostics {
  scope?: 'project';
  unavailable?: true;
  silent?: SilentTrack[];
  output?: OutputProblem[];
  facts?: number;
  listen?: number;
  examples?: Pick<Finding, 'type' | 'level' | 'track' | 't' | 'noteId' | 'message'>[];
  notices?: Record<string, number>;
}
type SoundNote = Parameters<typeof trackSounds>[0]['tracks'][number]['clips'][number]['ns'][number];
type Silence = { r: number; t: number; code: string; message: string };
type Project = Score & Parameters<typeof trackSounds>[0] & {
  tracks: { name?: string; mute?: boolean; solo?: boolean }[];
};

const plain: Record<string, string> = {
  muted: '这条音轨静音了，不会响',
  solo: '别的音轨开了独奏，这条不会响',
  unassigned: '这个音还没有地方发声',
  'recording-missing': '没有匹配的录音，这个音不会响',
};

// Every reason a written note stays silent, keyed by note so causes are never counted twice.
function silentNotes(p: Project, sounds: ReturnType<typeof trackSounds>) {
  const silent = new Map<string, Silence>();
  const add = (id: string, s: Silence) => {
    if (!silent.has(id)) silent.set(id, s);
  };
  for (const [r, tr] of p.tracks.entries()) {
    if (heard(r, p)) continue;
    const code = tr.mute ? 'muted' : 'solo';
    for (const c of tr.clips)
      for (const n of c.ns) if (n.a !== 0 && n.t >= c.a && n.t < c.b) add(n.id, { r, t: n.t, code, message: plain[code] });
  }
  const errors = new Map<string, SoundIssue>();
  let general: SoundIssue | undefined;
  for (const issue of sounds.issues) {
    if (issue.level !== 'error') continue;
    if (issue.noteId && !errors.has(issue.noteId)) errors.set(issue.noteId, issue);
    // Version or scheme problems are reported once but silence every unmapped note.
    if (!issue.path?.startsWith('$.tracks')) general ??= issue;
  }
  for (const e of sounds.byId.values()) {
    if (e.event) continue;
    const issue = errors.get(e.noteId) ?? general;
    add(e.noteId, issue
      ? { r: e.r, t: e.t, code: issue.code, message: issue.message }
      : { r: e.r, t: e.t, code: 'unassigned', message: plain.unassigned });
  }
  for (const [r] of p.tracks.entries())
    if (heard(r, p))
      for (const { n, diagnostic } of missingRecordingNotes<SoundNote>(p, r))
        add(n.id, { r, t: n.t, code: 'recording-missing', message: diagnostic || plain['recording-missing'] });
  return silent;
}

function byTrack(p: Project, silent: Map<string, Silence>) {
  const tracks = new Map<number, SilentTrack>();
  for (const [noteId, { r, t, code, message }] of silent) {
    let row = tracks.get(r);
    if (!row) {
      row = { track: r + 1, ...(p.tracks[r].name && { name: p.tracks[r].name }), notes: 0, causes: {}, t, noteId, message };
      tracks.set(r, row);
    }
    row.notes++;
    row.causes[code] = (row.causes[code] ?? 0) + 1;
    if (t < row.t) Object.assign(row, { t, noteId, message });
  }
  return [...tracks.values()].sort((a, b) => a.track - b.track);
}

// A write has already succeeded. Diagnostics must never turn that into a failed
// command, nor repeat the entire score in the assistant's context.
export function writeDiagnostics(project: unknown, report?: ReturnType<typeof health>): { diagnostics?: Diagnostics } {
  try {
    const p = project as Project;
    const sheet = report ?? health(p);
    const sounds = trackSounds(p);
    const silent = silentNotes(p, sounds);
    const errors = new Map<string, OutputProblem>();
    const notices: Record<string, number> = {};
    for (const issue of sounds.issues) {
      const { code, level, r, t, noteId } = issue;
      if (level !== 'error') {
        notices[code] = (notices[code] ?? 0) + 1;
        continue;
      }
      // Silent notes are already listed per track.
      if (noteId && silent.has(noteId)) continue;
      const prev = errors.get(code);
      if (prev && prev.t <= t) prev.count++;
      else errors.set(code, { code, count: (prev?.count ?? 0) + 1, track: r == null ? undefined : r + 1, t, noteId,
        message: issue.message, ...(issue.fix && { fix: issue.fix }) });
    }
    if (!sheet.factCount && !sheet.listenCount && !silent.size && !errors.size && !Object.keys(notices).length)
      return {};
    const seen = new Set<string>();
    const examples: Diagnostics['examples'] = [];
    for (const { type, level, track, t, noteId, message } of sheet.issues) {
      if (seen.has(type)) continue;
      seen.add(type);
      examples.push({ type, level, track, t, noteId, message });
    }
    return { diagnostics: {
      scope: 'project',
      ...(silent.size && { silent: byTrack(p, silent) }),
      ...(errors.size && { output: [...errors.values()] }),
      ...(sheet.factCount && { facts: sheet.factCount }),
      ...(sheet.listenCount && { listen: sheet.listenCount }),
      ...(examples.length && !report && { examples }),
      ...(Object.keys(notices).length && { notices }),
    } };
  } catch {
    return { diagnostics: { unavailable: true } };
  }
}
