// Minimal ESM browser shim for Node's `path` module used by kuromoji BrowserDictionaryLoader
export function join(...parts: string[]): string {
  const filtered = parts.filter((p) => typeof p === 'string' && p.length > 0);
  if (filtered.length === 0) return '.';

  let joined = filtered.join('/');
  // Preserve leading http(s):// if present, collapse duplicate slashes elsewhere
  joined = joined.replace(/([^:])\/{2,}/g, '$1/').replace(/^\/{2,}/, '/');
  return normalize(joined);
}

export function normalize(p: string): string {
  if (!p) return '.';
  const isAbs = p.startsWith('/');
  const hasTrailingSlash = p.endsWith('/') && p.length > 1;
  const segments = p.split('/');
  const stack: string[] = [];

  for (const seg of segments) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (stack.length > 0 && stack[stack.length - 1] !== '..') {
        stack.pop();
      } else if (!isAbs) {
        stack.push('..');
      }
    } else {
      stack.push(seg);
    }
  }

  let res = (isAbs ? '/' : '') + stack.join('/');
  if (!res) res = isAbs ? '/' : '.';
  if (hasTrailingSlash && !res.endsWith('/')) res += '/';
  return res;
}

export function resolve(...parts: string[]): string {
  return join(...parts);
}

export function dirname(p: string): string {
  if (!p) return '.';
  const cleaned = p.replace(/\/+$/, '');
  const idx = cleaned.lastIndexOf('/');
  if (idx === -1) return '.';
  if (idx === 0) return '/';
  return cleaned.slice(0, idx);
}

export function basename(p: string): string {
  if (!p) return '';
  const cleaned = p.replace(/\/+$/, '');
  const idx = cleaned.lastIndexOf('/');
  return idx === -1 ? cleaned : cleaned.slice(idx + 1);
}

export const sep = '/';
export const posix = { join, normalize, resolve, dirname, basename, sep };

export default {
  join,
  normalize,
  resolve,
  dirname,
  basename,
  sep,
  posix,
};
