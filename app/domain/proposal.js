import { voices } from './catalog.js';
import { all, modify } from './score.js';
import { validate } from './validate.js';
// An imported project receives a fresh local draft ID. Revisions and note IDs
// remain stable so proposals made from the saved document can still be heard.
export function checkProposal(a, p, preview = undefined) {
  if (!p || a?.format !== 'RSNote-proposal-1' || !a.revision || a.revision !== p.revision)
    throw Error('工程版本不一致，请从当前工程重新生成建议');
  const v = a.voice == null ? null : voices.findIndex((s) => s.id === a.voice);
  if (
    !Number.isInteger(a.track) ||
    !p.tracks[a.track] ||
    !Number.isInteger(a.shift) ||
    Math.abs(a.shift) > 36000 ||
    v === -1 ||
    !Array.isArray(a.ids) ||
    !a.ids.length ||
    a.ids.length > 60000 ||
    (!a.shift && v == null)
  )
    throw Error('建议数据无效');
  const ids = new Set(a.ids),
    ns = all(p).filter((n) => n.r === a.track && ids.has(n.id));
  const copy = { ...p, tracks: structuredClone(p.tracks) };
  if (ids.size !== a.ids.length || ns.length !== ids.size || !modify(copy, a.ids, a.shift, 0, v))
    throw Error('目标音已变化，或修改引发冲突，未应用建议');
  validate({ format: 'RSNote-prototype-1', project: copy });
  preview?.(p, copy);
  return { ns, v };
}
