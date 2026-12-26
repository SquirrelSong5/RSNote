import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { launchBrowser } from './headless.ts';
import { sketch } from './legacy.js';
import { uid } from '../domain/score.js';
import { makeProposal } from '../domain/proposal-ops.ts';

// Headless editor flow for a version 2 proposal: load, shared loop for before
// and after, pick ops, accept with one undo, discard, and stale rejection.
test(
  '外部建议 · 多轨试改、同范围前后试听、按操作采纳与撤销',
  { skip: !process.env.RSNOTE_TEST_CHROME },
  async () => {
    const bundle = await build({
      stdin: {
        contents: `
    import { startProposal, pickProposalOps, finishTrial } from './ui/trial.js';
    import { state } from './ui/session.js';
    import { undo } from './ui/history.js';
    Object.assign(window,{startProposal,pickProposalOps,finishTrial,state,undo});
   `,
        resolveDir: process.cwd(),
      },
      write: false,
      bundle: true,
      plugins: [
        {
          name: 'shell',
          setup(builder) {
            builder.onLoad({ filter: /[\\/](workspace|media|projects|timeline)\.js$/ }, () => ({
              contents: `
       export const render=()=>{}, head=render, autosave=render, renderViewport=render, viewWidth=render,
       chooseTrack=(r)=>window.state.focus=r, revealTrack=render, prepareMedia=render, D={};
     `,
            }));
          },
        },
      ],
    });
    const project: any = { ...sketch(), revision: uid(), futureProject: { keep: true } };
    const doc = { format: 'RSNote-prototype-1', project, view: {} };
    const { proposal, window: win } = makeProposal(doc as any, {
      range: [0, 24],
      tracks: [1, 2],
      ops: [
        { op: 'note.set', track: 1, start: 0, end: 24, transpose: 2 },
        { op: 'note.set', track: 2, start: 0, end: 24, shift: 1 },
      ],
    });
    proposal.label = 'AI 改编 <试>';
    const browser = await launchBrowser();
    try {
      const page = await browser.newPage({ viewport: { width: 1020, height: 714 } });
      page.setDefaultTimeout(4000);
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.route('https://localhost/**', (route) =>
        route.fulfill({ contentType: 'text/html', body: '<dialog></dialog><div id="toast"></div>' }),
      );
      await page.goto('https://localhost/');
      await page.addStyleTag({ content: readFileSync('ui/ui.css', 'utf8') });
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      const original = JSON.stringify(project.tracks);
      await page.evaluate((p) => Object.assign((window as any).state, { p, loop: null, cursor: 0 }), project);
      await page.evaluate((a) => (window as any).startProposal(a), proposal);
      const s1 = await page.evaluate(() => {
        const { state } = window as any;
        return {
          loop: state.loop,
          name: state.trial.name,
          before: JSON.stringify(state.trial.s.tracks),
          after: state.p.tracks,
          summary: state.trial.summary,
        };
      });
      assert.deepEqual(s1.loop, win, 'before and after share one loop window');
      assert.equal(s1.before, original);
      assert.deepEqual(s1.after.slice(2), project.tracks.slice(2));
      assert.notDeepEqual(s1.after[0], project.tracks[0]);
      assert.match(s1.summary, /改 \d+/);
      // Choose only the second op in the real dialog.
      await page.evaluate(() => (window as any).pickProposalOps());
      assert.equal(await page.textContent('#dialog-title'), '选择要采纳的操作');
      assert.equal(await page.locator('input[name=op]').count(), 2);
      assert.equal(await page.getByRole('switch', { name: /1 · 修改 · 轨 1/ }).count(), 1);
      await page.getByRole('switch', { name: /1 · 修改/ }).uncheck();
      await page.getByRole('button', { name: '试听所选' }).click();
      const s2 = await page.evaluate(() => {
        const { state } = window as any;
        return { only: state.trial.proposal.only, tracks: state.p.tracks, loop: state.loop };
      });
      assert.deepEqual(s2.only, [2]);
      assert.deepEqual(s2.tracks[0], project.tracks[0]);
      assert.notDeepEqual(s2.tracks[1], project.tracks[1]);
      // Accept, then one undo restores the original.
      await page.evaluate(() => (window as any).finishTrial(true));
      const s3 = await page.evaluate(() => {
        const { state } = window as any;
        return { trial: state.trial, tracks: state.p.tracks, history: state.historyList.length };
      });
      assert.equal(s3.trial, null);
      assert.equal(s3.history, 1);
      assert.deepEqual(s3.tracks[0], project.tracks[0]);
      await page.evaluate(() => (window as any).undo());
      assert.equal(await page.evaluate(() => JSON.stringify((window as any).state.p.tracks)), original);
      // Discard leaves the draft untouched.
      await page.evaluate((a) => (window as any).startProposal(a), proposal);
      await page.evaluate(() => (window as any).finishTrial(false));
      assert.equal(await page.evaluate(() => JSON.stringify((window as any).state.p.tracks)), original);
      // An unsaved edit on a scoped track makes the proposal stale.
      const stale = await page.evaluate((a) => {
        const { state } = window as any;
        state.p.tracks[0].clips[0].ns[0].a = 0.11;
        try {
          (window as any).startProposal(a);
          return null;
        } catch (e) {
          return (e as Error).message + '|' + String(state.trial);
        }
      }, proposal);
      assert.match(stale ?? '', /已变化.*\|null$/);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);
