// Post-build: rewrite root-relative internal paths ("/img/logo.svg") to relative
// ones ("../img/logo.svg") so the built site works at a domain root, in any
// subfolder, and opened straight from disk. LWS PATH RULE.
//
//   node scripts/relative-paths.mjs [dir] [--file-links]
//
// dir           built site folder (default: dist)
// --file-links  also point page links at index.html, so clicking around works
//               when the site is opened from disk (used for client backups)
//
// Left alone on purpose:
//   404.html  Netlify serves it at any missing URL depth, so it needs root paths
//   admin/    Decap CMS, already relative, only runs on Netlify
//   //host, https://, mailto:, tel:, #anchors  not internal paths

import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, dirname, sep, extname } from 'node:path';

const args = process.argv.slice(2);
const fileLinks = args.includes('--file-links');
const root = args.find((a) => !a.startsWith('--')) || 'dist';
const base = (process.env.BASE_PATH || '/').replace(/\/?$/, '/');

const SKIP = (rel) => rel === '404.html' || rel.startsWith('admin' + sep);
const ATTRS = 'href|src|srcset|poster|action|component-url|renderer-url|before-hydration-url';

async function walk(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else out.push(p);
  }
  return out;
}

// "/meetings/?x#y" seen from a file in folder `fromDir` -> "../meetings/?x#y"
function rel(url, fromDir, isPageLink) {
  // already relative (second pass on a built copy): only add index.html
  if (fileLinks && isPageLink && url.startsWith('.')) {
    return url.replace(/^([^?#]*\/)([?#].*)?$/, (_, p, s = '') => p + 'index.html' + s);
  }
  if (!url.startsWith('/') || url.startsWith('//')) return url;
  let path = url.startsWith(base) ? url.slice(base.length - 1) : url;
  const m = path.match(/^([^?#]*)(.*)$/);
  let [, p, suffix] = m;
  if (fileLinks && isPageLink && (p.endsWith('/') || !extname(p))) {
    p = p.replace(/\/?$/, '/') + 'index.html';
  }
  let r = relative(fromDir, join(root, p)).split(sep).join('/');
  if (p.endsWith('/') && r) r += '/';
  if (!r) r = fileLinks && isPageLink ? 'index.html' : './';
  if (!r.startsWith('.')) r = './' + r;
  return r + suffix;
}

function fixCss(css, fromDir) {
  return css.replace(/url\((['"]?)(\/[^'")]+)\1\)/g, (_, q, u) => `url(${q}${rel(u, fromDir, false)}${q})`);
}

let changed = 0;
for (const file of await walk(root)) {
  const r = relative(root, file);
  if (SKIP(r)) continue;
  const ext = extname(file);
  if (ext !== '.html' && ext !== '.css') continue;
  const fromDir = dirname(file);
  const before = await readFile(file, 'utf8');
  let after;
  if (ext === '.css') {
    after = fixCss(before, fromDir);
  } else {
    after = before.replace(
      new RegExp(`(\\s(?:${ATTRS})=)(["'])([^"']*)\\2`, 'g'),
      (_, attr, q, val) => {
        const isHref = /href=$/.test(attr);
        const v = /srcset=$/.test(attr)
          ? val.replace(/(^|,\s*)(\/[^\s,]+)/g, (__, pre, u) => pre + rel(u, fromDir, false))
          : rel(val, fromDir, isHref);
        return `${attr}${q}${v}${q}`;
      },
    );
    after = after.replace(/<style\b[^>]*>[\s\S]*?<\/style>/g, (s) => fixCss(s, fromDir));
  }
  if (after !== before) {
    await writeFile(file, after);
    changed++;
  }
}
console.log(`relative-paths: rewrote ${changed} file(s) in ${root}${fileLinks ? ' (file links)' : ''}`);
