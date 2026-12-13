const root = document.documentElement;
root.dataset.platform = window.desktop.platform;
const switchers = document.querySelectorAll('.theme-switch');
const sun =
  '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>';
const moon = '<path d="M20.8 14A9 9 0 0 1 10 3.2 9 9 0 1 0 20.8 14Z"/>';
export function applyTheme(mode) {
  root.dataset.theme = mode;
  const light = mode === 'light';
  for (const button of switchers) {
    button.dataset.tip = light ? '切换到深色模式' : '切换到浅色模式';
    button.setAttribute('aria-label', button.dataset.tip);
    button.innerHTML =
      '<svg width="17" height="17" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" fill="none">' +
      (light ? moon : sun) +
      '</svg>';
  }
  window.desktop.theme(mode);
}
applyTheme(localStorage.getItem('appearance') === 'light' ? 'light' : 'dark');
switchers.forEach((button) =>
  button.addEventListener('click', () => {
    const mode = root.dataset.theme === 'light' ? 'dark' : 'light';
    localStorage.setItem('appearance', mode);
    applyTheme(mode);
  }),
);
