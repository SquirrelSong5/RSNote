import { health, type Score } from './adapt.ts';
import { recordingWarnings } from './recording-layers.ts';
import { trackSounds, type SoundIssue } from './sound-plan.ts';

type Finding = ReturnType<typeof health>['issues'][number];
type OutputProblem = Pick<SoundIssue, 'code' | 't' | 'noteId'> & { count: number; track?: number; reason: string };
interface Diagnostics {
  scope?: 'project';
  unavailable?: true;
  missingRecordings?: number;
  firstMissing?: ReturnType<typeof recordingWarnings>['missingRecordings'][number];
  output?: OutputProblem[];
  facts?: number;
  listen?: number;
  examples?: Pick<Finding, 'type' | 'level' | 'track' | 't' | 'noteId' | 'reason'>[];
  notices?: Record<string, number>;
}

// A write has already succeeded. Diagnostics must never turn that into a failed
// command, nor repeat the entire score in the assistant's context.
export function writeDiagnostics(project: unknown, report?: ReturnType<typeof health>,
  recordings?: ReturnType<typeof recordingWarnings>): { diagnostics?: Diagnostics } {
  try {
    const p = project as Score & Parameters<typeof trackSounds>[0] & Parameters<typeof recordingWarnings>[0];
    const sheet = report ?? health(p);
    const missing = (recordings ?? recordingWarnings(p)).missingRecordings ?? [];
    const errors = new Map<string, OutputProblem>();
    const notices: Record<string, number> = {};
    for (const issue of trackSounds(p).issues) {
      const { code, level, r, t, noteId } = issue;
      if (level !== 'error') {
        notices[code] = (notices[code] ?? 0) + 1;
        continue;
      }
      const prev = errors.get(code);
      if (prev && prev.t <= t) prev.count++;
      else errors.set(code, { code, count: (prev?.count ?? 0) + 1, track: r == null ? undefined : r + 1, t, noteId,
        reason: issue.detail ?? issue.message });
    }
    if (!sheet.factCount && !sheet.listenCount && !missing.length && !errors.size && !Object.keys(notices).length)
      return {};
    const seen = new Set<string>();
    const examples: Diagnostics['examples'] = [];
    for (const { type, level, track, t, noteId, reason } of sheet.issues) {
      if (seen.has(type)) continue;
      seen.add(type);
      examples.push({ type, level, track, t, noteId, reason });
    }
    return { diagnostics: {
      scope: 'project',
      ...(missing.length && { missingRecordings: missing.reduce((sum, item) => sum + item.missing, 0),
        firstMissing: missing.reduce((a, b) => a.firstTick <= b.firstTick ? a : b) }),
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
