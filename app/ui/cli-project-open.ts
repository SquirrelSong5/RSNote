import { tip } from './dom.js';
import { recover } from './projects.js';
import { state } from './session.js';

const home = document.getElementById('home');
const studio = document.getElementById('studio');
let pending: string | undefined;
let opening = false;
let timer = 0;

function schedule() {
  if (pending && !timer && !opening) timer = window.setTimeout(openPending, 200);
}

async function openPending() {
  timer = 0;
  if (
    state.trial ||
    state.drag ||
    home.inert ||
    studio.inert ||
    document.querySelector(
      'dialog[open], #popup:not([hidden]), :popover-open:not([role="tooltip"])',
    )
  ) {
    schedule();
    return;
  }
  const id = pending;
  pending = undefined;
  opening = true;
  home.inert = studio.inert = true;
  try {
    const rows = await window.desktop.recent();
    if (rows.some((row) => row.id === id && !row.draft)) await recover(id);
  } catch {
    tip('无法自动打开新工程，请在最近工程中重试');
  } finally {
    home.inert = studio.inert = false;
    opening = false;
    schedule();
  }
}

export function queueCliProject(id: string) {
  pending = id;
  schedule();
}
