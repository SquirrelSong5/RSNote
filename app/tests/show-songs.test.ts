import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rehearsal } from './show-fixture.ts';
import { layoutLibrary } from '../native/layout-library.ts';
import { exampleLayout } from '../domain/layout-rule.ts';
import { run } from '../cli/show.ts';
import type { XYZ } from '../domain/show.ts';

test('两曲共用布局快照，直线移动与折返环绕固定席，锚点、随行、发射与跳播', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-two-')),
    old = process.env.RSNOTE_PROFILE;
  process.env.RSNOTE_PROFILE = dir;
  t.after(() => {
    if (old === undefined) delete process.env.RSNOTE_PROFILE;
    else process.env.RSNOTE_PROFILE = old;
    rmSync(dir, { recursive: true, force: true });
  });
  layoutLibrary({ action: 'save', name: '回廊', rule: exampleLayout() });
  for (const fixed of [false, true]) {
    const { q, show } = rehearsal();
    q.name = fixed ? 'court' : 'line';
    if (fixed) for (const n of q.tracks[0].clips[0].ns) n.k = 20 - n.k;
    const seat = show.views[2];
    show.views = [seat];
    delete show.screen;
    delete seat.offset;
    if (fixed) {
      seat.id = '中庭';
      seat.position = [{ t: 0, v: [16, 4, 6] }];
      seat.look = [
        { t: 0, v: [0, -10, 0] },
        { t: 40, v: [90, -10, 0] },
        { t: 80, v: [360, -10, 0] },
      ];
      seat.fov = 80;
      const trail = show.layers.find((l) => l.emit);
      trail.turn = true;
      trail.at = [0, -1, -3];
      const orbit = show.layers.find((l) => l.route);
      orbit.route = Array.from({ length: 41 }, (_, i) => {
        const angle = ((i <= 20 ? i : 20 + (i - 20) * 3) * Math.PI) / 40;
        return { t: i * 2, v: [16 + 3 * Math.sin(angle), 4, 6 - 3 * Math.cos(angle)] as XYZ };
      });
    }
    const rule = layoutLibrary({ action: 'list' }).entries[0].rule;
    for (const custom of [!fixed, fixed]) {
      const file = join(dir, q.name + custom + '.rsn');
      writeFileSync(
        file,
        JSON.stringify({
          format: 'RSNote-prototype-1',
          project: { ...q, show, buildRule: custom ? rule : undefined },
        }),
      );
      if (process.env.RSNOTE_SHOW_SHOTS)
        copyFileSync(
          file,
          join(process.env.RSNOTE_SHOW_SHOTS, q.name + (custom ? '-court' : '-straight') + '.rsn'),
        );
      const info = await run(['inspect', file]);
      assert.ok(typeof info === 'object' && 'notes' in info);
      const note = info.notes.find((n) => n.t === 50);
      assert.deepEqual(info.missing, []);
      assert.equal(info.settings.layout, custom ? 'custom' : 'straight');
      const frames = [];
      for (const tick of [22, 46, 22]) {
        const name = q.name + custom + '-' + frames.length;
        const png = join(dir, name + '.png');
        const f = await run(['frame', file, '--tick', String(tick), '--points', '--out', png]);
        assert.ok(typeof f === 'object' && 'points' in f);
        const select = (id: string) => f.points.filter((p) => p.id === id);
        assert.deepEqual(select('锚点')[0].pos, [note.at[0], note.at[1] + 1, note.at[2]]);
        assert.deepEqual(select('随行')[0].pos, [f.actor[0] - 1, f.actor[1] + 1.5, f.actor[2] - 6]);
        assert.equal(select('随行').length, 1);
        assert.equal(new Set(select('余迹').map((p) => p.birth)).size, 7);
        assert.ok(new Set(select('余迹').map((p) => String(p.pos))).size > 1);
        if (custom === fixed && !frames.length) {
          for (const id of ['锚点', fixed ? '转头' : '随行', '余迹'])
            assert.ok(
              select(id).some((p) => p.visible),
              id,
            );
        }
        if (frames.length === 1) assert.equal(String(frames[0].actor) === String(f.actor), fixed);
        if (frames.length === 2)
          assert.deepEqual(readFileSync(png), readFileSync(join(dir, q.name + custom + '-0.png')));
        frames.push(f);
        if (process.env.RSNOTE_SHOW_SHOTS && custom === fixed) {
          copyFileSync(png, join(process.env.RSNOTE_SHOW_SHOTS, name + '.png'));
          writeFileSync(
            join(process.env.RSNOTE_SHOW_SHOTS, name + '.json'),
            JSON.stringify({ note, ...f }, null, 2),
          );
        }
      }
    }
  }
});
