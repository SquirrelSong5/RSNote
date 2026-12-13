import './theme.js';
import './tooltip.js';
window.onunhandledrejection = (e) => alert(e.reason?.message || String(e.reason));
try {
  await import('./actions.js');
  await import('./gestures.js');
} catch (error) {
  document.querySelector('#entries').textContent = error.message;
  document.querySelector('[data-a=sample]').disabled = true;
  console.error(error);
}
