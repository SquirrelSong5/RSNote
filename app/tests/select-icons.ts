import { ic } from '../ui/icons.ts';

// Dialog fixtures omit boot.js. Supply the same SVG masks for native select controls.
export const selectIcons =
  ':root{' +
  ['down', 'check']
    .map((name) => {
      const svg = ic(name, 16).replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ');
      return '--icon-' + name + ':url("data:image/svg+xml,' + encodeURIComponent(svg) + '");';
    })
    .join('') +
  '}';
