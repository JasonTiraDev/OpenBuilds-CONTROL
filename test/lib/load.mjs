import fs from 'node:fs';

// The app loads its files as plain scripts that share one window, so do the same here
const window = {};

export default function load(...files) {
  for (const file of files) {
    new Function('window', fs.readFileSync(new URL('../../app/js/' + file, import.meta.url), 'utf8'))(window);
  }
  return window;
}
