import './theme.js';
import './tooltip.js';
import { ic } from './dom.js';

// Native select pseudo-elements cannot host inline SVG. Reuse the same paths as masks.
for (const name of ['check', 'down']) {
  const svg = ic(name, 16).replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ');
  document.documentElement.style.setProperty('--icon-' + name, 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")');
}
window.onunhandledrejection = (e) => alert(e.reason?.message || String(e.reason));
try {
  await import('./actions.js');
  await import('./gestures.js');
  await import('./cli-activity.ts');
  await import('./desktop-session.ts');
} catch (error) {
  document.querySelector('#entries').textContent = error.message;
  document.querySelector('[data-a=sample]').disabled = true;
  console.error(error);
}
