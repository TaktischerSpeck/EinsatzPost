'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

function check(ok) {
  if (!ok) throw Object.assign(new Error('Invalid symbol gallery'), { status: 400 });
}

function label(value, max) {
  check(typeof value === 'string' && value.trim() && value.length <= max && !/[\x00-\x1f]/.test(value));
  return value.trim();
}

// Only accept JPEGs produced by the editor. Bound the encoded and decoded sizes.
function jpeg(data, limit, edge) {
  const prefix = 'data:image/jpeg;base64,';
  check(typeof data === 'string' && data.startsWith(prefix) && data.length <= limit);
  const bytes = Buffer.from(data.slice(prefix.length), 'base64');
  check(bytes.length >= 30 && bytes.readUInt16BE(0) === 0xffd8 && bytes.readUInt16BE(bytes.length - 2) === 0xffd9);
  let frame = false;
  for (let i = 2; i + 4 < bytes.length;) {
    check(bytes[i] === 255);
    const marker = bytes[i + 1], size = bytes.readUInt16BE(i + 2);
    check(size >= 2 && i + 2 + size < bytes.length);
    if (marker === 0xc0 || marker === 0xc2) {
      check(size >= 11 && !frame);
      const h = bytes.readUInt16BE(i + 5), w = bytes.readUInt16BE(i + 7);
      check(h > 0 && w > 0 && Math.max(w, h) <= edge);
      frame = true;
    }
    if (marker === 0xda && frame) return bytes;
    i += size + 2;
  }
  check(false);
}

// During startup, only metadata is accepted. A write may reference existing
// images or carry a new pair of JPEGs. No client-supplied path is ever used.
function parseGallery(input, current) {
  check(Array.isArray(input?.categories) && input.categories.length <= 100);
  check(Array.isArray(input.images) && input.images.length <= 200);
  const categories = input.categories.map(name => label(name, 60));
  check(new Set(categories.map(name => name.toLowerCase())).size === categories.length);
  const uploads = new Map(), ids = new Set();
  const images = input.images.map(item => {
    const title = label(item?.title, 100);
    check(Array.isArray(item.categories) && item.categories.length && item.categories.length <= categories.length);
    check(item.categories.every(name => categories.includes(name)));
    const tags = [...new Set(item.categories)];
    let id = item.id;
    if (item.data !== undefined) {
      check(current && !id);
      const full = jpeg(item.data, 3400000, 2400);
      const thumb = jpeg(item.thumb, 220000, 480);
      id = crypto.createHash('sha256').update(full).digest('hex');
      if (!current.images.some(image => image.id === id)) uploads.set(id, { full, thumb });
    } else {
      check(typeof id === 'string' && /^[a-f0-9]{64}$/.test(id));
      check(!current || current.images.some(image => image.id === id));
    }
    check(!ids.has(id));
    ids.add(id);
    return { id, title, categories: tags };
  });
  return { gallery: { categories, images }, uploads };
}

const imagePath = (root, id, thumb) => path.join(root, 'symbols', id + (thumb ? '.thumb.jpg' : '.jpg'));

async function sendImage(req, res, root, gallery, pathname) {
  const match = /^\/api\/symbols\/([a-f0-9]{64})(\/thumb)?$/.exec(pathname);
  if (!match || !gallery?.images.some(item => item.id === match[1])) return false;
  let bytes;
  try { bytes = await fs.readFile(imagePath(root, match[1], match[2])); }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': bytes.length, 'Cache-Control': 'private, no-cache' });
  res.end(req.method === 'HEAD' ? undefined : bytes);
  return true;
}

async function removeImages(root, ids) {
  for (const id of ids) for (const thumb of [true, false]) {
    await fs.rm(imagePath(root, id, thumb), { force: true }).catch(error => console.warn('Symbol cleanup failed', error.message));
  }
}

async function saveWithImages(root, before, after, uploads, commit) {
  try {
    if (uploads.size) await fs.mkdir(path.join(root, 'symbols'), { recursive: true, mode: 0o700 });
    for (const [id, { full, thumb }] of uploads) {
      await fs.writeFile(imagePath(root, id, false), full, { mode: 0o600 });
      await fs.writeFile(imagePath(root, id, true), thumb, { mode: 0o600 });
    }
    await commit();
  } catch (error) {
    await removeImages(root, uploads.keys());
    throw error;
  }
  const removed = (before?.images || []).filter(old => !after?.images.some(item => old.id === item.id));
  await removeImages(root, removed.map(item => item.id));
}

module.exports = { parseGallery, sendImage, saveWithImages };
