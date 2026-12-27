// Reads the archives with the graders and samples of a problem: .zip (stored and deflated entries), .tar and .tar.gz.
const MAX_FILES = 400;
const MAX_TOTAL = 40 * 1024 * 1024;

async function inflate(bytes, limit, format = 'deflate-raw') {
  const out = [];
  let size = 0;
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format)).getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) { reader.cancel().catch(() => {}); throw new Error('The attachment is too big.'); }
    out.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const part of out) { all.set(part, at); at += part.length; }
  return all;
}

/** Returns the selected files and the total bytes expanded, including skipped data from compressed TARs. */
export async function unpack(name, data, want, limit = MAX_TOTAL) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (/\.zip$/i.test(name)) {
    const files = await unzip(bytes, want, limit);
    return { files, size: files.reduce((sum, f) => sum + f.bytes.byteLength, 0) };
  }
  const tar = /z$/i.test(name) ? await inflate(bytes, limit, 'gzip') : bytes;
  if (tar.byteLength > limit) throw new Error('The attachment is too big.');
  return { files: untar(tar, want), size: tar.byteLength };
}
export const isArchive = (name) => /\.(zip|tar|tgz|tar\.gz)$/i.test(name);

const cleanPath = (path) => path.replaceAll('\\', '/').replace(/^(\.?\/)+/, '');

export function untar(bytes, want = () => true) {
  const files = [];
  const text = (from, length) => new TextDecoder().decode(bytes.subarray(from, from + length)).split('\0')[0];
  for (let at = 0; at + 512 <= bytes.length && bytes[at];) {
    const size = parseInt(text(at + 124, 12).trim() || '0', 8);
    if (!Number.isSafeInteger(size) || size < 0) throw new Error('The attachment is damaged.');
    const prefix = text(at + 257, 5) === 'ustar' ? text(at + 345, 155) : '';
    const path = cleanPath((prefix ? `${prefix}/` : '') + text(at, 100));
    const type = String.fromCharCode(bytes[at + 156] || 48);
    if (size > bytes.length - at - 512) throw new Error('The attachment is damaged.');
    if (type === '0' && path && want(path, size)) files.push({ path, bytes: bytes.slice(at + 512, at + 512 + size) });
    at += 512 + Math.ceil(size / 512) * 512;
    if (files.length > MAX_FILES) throw new Error('The attachment has too many files.');
  }
  return files;
}

export async function unzip(data, want = () => true, limit = MAX_TOTAL) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  const lowest = Math.max(0, end - 65535);
  while (end >= lowest && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < lowest) throw new Error('The attachment is not a ZIP file.');
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  if (count > MAX_FILES) throw new Error('The attachment has too many files.');
  const files = [];
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) throw new Error('The attachment is damaged.');
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const packed = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const start = view.getUint32(at + 42, true);
    const path = cleanPath(new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength)));
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    if (!path || path.endsWith('/') || !want(path, size)) continue;
    if (flags & 1) throw new Error('The attachment has a password.');
    if (start + 30 > bytes.length || view.getUint32(start, true) !== 0x04034b50) throw new Error('The attachment is damaged.');
    const from = start + 30 + view.getUint16(start + 26, true) + view.getUint16(start + 28, true);
    const body = bytes.subarray(from, from + packed);
    if (method !== 0 && method !== 8) throw new Error('The attachment is packed in an unknown way.');
    if (packed > bytes.length - from) throw new Error('The attachment is damaged.');
    if (method === 0 && body.length > limit - total) throw new Error('The attachment is too big.');
    const content = method === 0 ? body.slice() : await inflate(body, limit - total);
    total += content.length;
    files.push({ path, bytes: content });
  }
  return files;
}
