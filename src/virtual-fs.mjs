// In-memory replacement for the handful of node:fs calls the storage engine
// makes. Vite aliases `node:fs` to this file, so the unmodified engine runs in
// the browser: a "disk" is just a Buffer in a Map.
//
// Only the synchronous API used by engine/fs.mjs is implemented:
//   openSync, closeSync, readSync, writeSync, ftruncateSync, fsyncSync, fstatSync

import { Buffer } from 'buffer';

/** @type {Map<string, { data: Buffer }>} */
const files = new Map();
/** @type {Map<number, string>} */
const handles = new Map();
let nextFd = 3;

function file(path, { create = false, truncate = false } = {}) {
  let f = files.get(path);
  if (!f) {
    if (!create) {
      const err = new Error(`ENOENT: no such file or directory, open '${path}'`);
      err.code = 'ENOENT';
      throw err;
    }
    f = { data: Buffer.alloc(0) };
    files.set(path, f);
  }
  if (truncate) f.data = Buffer.alloc(0);
  return f;
}

function ensure(f, size) {
  if (f.data.length >= size) return;
  const next = Buffer.alloc(Math.max(size, f.data.length + 64));
  f.data.copy(next, 0, 0, f.data.length);
  f.data = next;
}

function openSync(path, flags = 'r', _mode) {
  const create = flags.includes('w') || flags.includes('a') || flags.includes('+');
  const truncate = flags.startsWith('w');
  file(path, { create: create && flags.startsWith('w'), truncate });
  const fd = nextFd++;
  handles.set(fd, path);
  return fd;
}

function closeSync(fd) {
  handles.delete(fd);
}

function readSync(fd, buffer, offset = 0, length = buffer.length, position = 0) {
  const f = file(handles.get(fd) ?? '');
  const start = position ?? f.data.length;
  const n = Math.max(0, Math.min(length, f.data.length - start));
  if (n > 0) f.data.copy(buffer, offset, start, start + n);
  return n;
}

function writeSync(fd, buffer, offset = 0, length = buffer.length, position = 0) {
  const f = file(handles.get(fd) ?? '');
  const start = position ?? f.data.length;
  ensure(f, start + length);
  buffer.copy(f.data, start, offset, offset + length);
  return length;
}

function ftruncateSync(fd, len = 0) {
  const f = file(handles.get(fd) ?? '');
  const next = Buffer.alloc(len);
  f.data.copy(next, 0, 0, Math.min(len, f.data.length));
  f.data = next;
}

function fsyncSync() {
  /* memory is already durable for the lifetime of the tab */
}

function fstatSync(fd) {
  const f = file(handles.get(fd) ?? '');
  return { size: f.data.length, isFile: () => true };
}

function existsSync(path) {
  return files.has(path);
}

function unlinkSync(path) {
  files.delete(path);
}

const fs = {
  openSync,
  closeSync,
  readSync,
  writeSync,
  ftruncateSync,
  fsyncSync,
  fstatSync,
  existsSync,
  unlinkSync,
};

export default fs;
export { openSync, closeSync, readSync, writeSync, ftruncateSync, fsyncSync, fstatSync, existsSync, unlinkSync };
