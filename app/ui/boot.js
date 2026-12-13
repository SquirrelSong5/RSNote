import './theme.js';
window.onunhandledrejection = (e) => alert(e.reason?.message || String(e.reason));
try {
  const { D } = await import('./media.js');
  if (!D.notes.length) {
    document.querySelector('.feature h2').textContent = '月下小调';
    document.querySelector('.feature p').textContent = '4 条音轨　 ·　70 个音符';
    document.querySelector('.featureTitle span:last-child').textContent = '00:06';
    document.querySelector('[data-a=sample]').dataset.a = 'demo';
  }
  await import('./actions.js');
  await import('./gestures.js');
} catch (error) {
  document.querySelector('#entries').textContent = error.message;
  document.querySelector('[data-a=sample]').disabled = true;
  console.error(error);
}
