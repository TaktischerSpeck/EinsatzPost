'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createServer, validateConfig } = require('../server');
const defaults = require('../config/defaults.json');
const token = 'test-only-admin-key-1234567890';

async function fixture(t, adminToken = token, existingDir) {
  const dataDir = existingDir || await fs.mkdtemp(path.join(os.tmpdir(), 'einsatzpost-test-'));
  const server = createServer({ dataDir, adminToken });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    if (!existingDir) await fs.rm(dataDir, { recursive: true, force: true });
  });
  return { dataDir, server, request: (route, options) => fetch('http://127.0.0.1:' + server.address().port + route, options) };
}
function writeOptions(config, revision, key = token) {
  return { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key }, body: JSON.stringify({ config, revision }) };
}
test('serves the app, reports health and blocks private paths', async t => {
  const { request } = await fixture(t);
  assert.equal((await request('/')).status, 200);
  assert.equal((await request('/editor.js')).headers.get('content-type'), 'text/javascript; charset=utf-8');
  for (const style of ['400Regular', '700Bold']) {
    const response = await request('/fonts/IBMPlexSans_' + style + '.woff2');
    assert.equal(response.headers.get('content-type'), 'font/woff2');
    assert.equal(Buffer.from(await response.arrayBuffer()).toString('ascii', 0, 4), 'wOF2');
  }
  assert.equal((await (await request('/api/health')).json()).status, 'ok');
  for (const route of ['/server.js', '/.env', '/%2e%2e%5cconfig/defaults.json', '/data/config.json', '/%00']) assert.equal((await request(route)).status, 404);
  assert.equal((await request('/', { method: 'POST' })).status, 405);
});
test('requires admin authentication and rejects invalid configuration', async t => {
  const { request } = await fixture(t);
  const { revision } = await (await request('/api/config')).json();
  assert.equal((await request('/api/config', writeOptions(defaults, revision, 'wrong'))).status, 401);
  const invalid = structuredClone(defaults); invalid.categories.push(invalid.categories[0]);
  assert.equal((await request('/api/config', writeOptions(invalid, revision))).status, 400);
  assert.equal((await request('/api/config', { method: 'PUT', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: '{broken' })).status, 400);
  assert.deepEqual((await (await request('/api/config')).json()).config, defaults);
});
test('persists admin changes and rejects concurrent stale edits', async t => {
  const first = await fixture(t);
  const initial = await (await first.request('/api/config')).json();
  const changed = structuredClone(defaults); changed.categories[0].color = '#00aa00';
  const saved = await first.request('/api/config', writeOptions(changed, initial.revision));
  assert.equal(saved.status, 200);
  const savedBody = await saved.json();
  assert.notEqual(savedBody.revision, initial.revision);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(first.dataDir, 'config.json'), 'utf8')), changed);
  assert.equal((await first.request('/api/config', writeOptions(defaults, initial.revision))).status, 409);
  const reopened = await fixture(t, token, first.dataDir);
  const fresh = await (await reopened.request('/api/config')).json();
  assert.deepEqual(fresh.config, changed);
  assert.equal(fresh.revision, savedBody.revision);
  const one = structuredClone(changed), two = structuredClone(changed);
  one.brand = 'First'; two.brand = 'Second';
  const results = await Promise.all([reopened.request('/api/config', writeOptions(one, fresh.revision)), reopened.request('/api/config', writeOptions(two, fresh.revision))]);
  assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
});
test('disables unconfigured admin and limits failed authentication', async t => {
  const disabled = await fixture(t, '');
  assert.equal((await (await disabled.request('/api/config')).json()).adminEnabled, false);
  assert.equal((await disabled.request('/api/config', writeOptions(defaults, 'unused'))).status, 503);
  const enabled = await fixture(t);
  for (let i = 0; i < 10; i++) assert.equal((await enabled.request('/api/config', writeOptions(defaults, 'unused', 'wrong'))).status, 401);
  assert.equal((await enabled.request('/api/config', writeOptions(defaults, 'unused', 'wrong'))).status, 429);
});
test('migrates legacy settings and validates configurable colors and vehicle codes', async t => {
  const legacy = structuredClone(defaults);
  delete legacy.colors; delete legacy.vehicles;
  legacy.categories[0].color = '#aabbcc';
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'einsatzpost-test-'));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dataDir, 'config.json'), JSON.stringify(legacy));
  const { request } = await fixture(t, token, dataDir);
  const initial = await (await request('/api/config')).json();
  assert.deepEqual(initial.config.colors, defaults.colors);
  assert.deepEqual(initial.config.vehicles, defaults.vehicles);
  assert.equal(initial.config.categories[0].color, '#aabbcc');
  const changed = structuredClone(initial.config);
  changed.colors = { background: '#123456', header: '#ffffff', footer: '#334455', text: '#F7FAFC' };
  changed.vehicles = [' HLF20 ', 'elw', 'DLK23/12'];
  const response = await request('/api/config', writeOptions(changed, initial.revision));
  assert.equal(response.status, 200);
  const saved = await response.json();
  assert.deepEqual(saved.config.vehicles, ['HLF20', 'ELW', 'DLK23/12']);
  assert.deepEqual(saved.config.colors, changed.colors);
  const disk = JSON.parse(await fs.readFile(path.join(dataDir, 'config.json'), 'utf8'));
  assert.deepEqual(disk.vehicles, saved.config.vehicles);
  const invalid = structuredClone(changed); invalid.colors.header = 'red';
  assert.throws(() => validateConfig(invalid));
  invalid.colors.header = '#ffffff'; invalid.vehicles = ['ELW', 'elw'];
  assert.throws(() => validateConfig(invalid));
  invalid.vehicles = ['vehicle-code-too-long'];
  assert.throws(() => validateConfig(invalid));
  invalid.vehicles = [];
  assert.deepEqual(validateConfig(invalid).vehicles, []);
});
test('persists posting templates, external resources and background settings; migrates older configuration', async t => {
  const legacy = structuredClone(defaults);
  delete legacy.captionTemplate; delete legacy.background; delete legacy.externalResources;
  const migrated = validateConfig(legacy);
  assert.equal(migrated.captionTemplate, defaults.captionTemplate);
  assert.deepEqual(migrated.background, defaults.background);
  assert.deepEqual(migrated.externalResources, defaults.externalResources);
  const { request } = await fixture(t);
  const initial = await (await request('/api/config')).json();
  const changed = structuredClone(migrated);
  changed.descriptionUsesCategoryColor = true;
  changed.captionTemplate = '🚒 {fahrzeuge}\n👮 {weitere_kraefte}';
  changed.externalResources = ['Polizei', 'OR1-10'];
  changed.background.gradientEnabled = true; changed.background.gradientAngle = 45;
  changed.background.gradientStart = '#ff0000'; changed.background.gradientEnd = '#000000';
  const saved = await request('/api/config', writeOptions(changed, initial.revision));
  assert.equal(saved.status, 200);
  assert.deepEqual((await saved.json()).config, changed);
  const invalid = structuredClone(changed); invalid.background.imageData = 'data:image/svg+xml,<svg/>';
  assert.throws(() => validateConfig(invalid));
  invalid.background.imageData = ''; invalid.background.imageOpacity = 2;
  assert.throws(() => validateConfig(invalid));
});

test('stores the uploaded background image across server restarts', async t => {
  const first = await fixture(t);
  const initial = await (await first.request('/api/config')).json();
  const changed = structuredClone(initial.config);
  changed.background.imageData = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAEAAQDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDzuiiivePEP//Z';
  changed.background.imageOpacity = .55;
  const response = await first.request('/api/config', writeOptions(changed, initial.revision));
  assert.equal(response.status, 200);
  const reopened = await fixture(t, token, first.dataDir);
  const loaded = await (await reopened.request('/api/config')).json();
  assert.equal(loaded.config.background.imageData, changed.background.imageData);
  assert.equal(loaded.config.background.imageOpacity, .55);
});

test('ships all 29 requested incident types with exact spacing and uniform family colors', () => {
  const expected = ['F 1', 'F 2', 'F 2 Y', 'F 3', 'F 3 Y', 'F BMA', 'F LKW / F ZUG', 'F RWM', 'F WALD 1', 'F WALD 2', 'H 1', 'H 1 – Ölspur', 'H 1 Y', 'H 1 Y – DLK', 'H 2', 'H ABST Y', 'H E-CALL Y', 'H EINST Y', 'H GAS 1', 'H GAS 2', 'H GEFAHR 1', 'H KLEMM 1 Y', 'H KLEMM 2 Y', 'H WASS Y', 'R 0', 'R 1', 'R 2', 'Brandsicherheitsdienst', 'Lohbergtunnel F Klein'];
  assert.deepEqual(defaults.categories.map(item => item.code), expected);
  const colors = { F: '#C83A35', H: '#235CA1', R: '#D65C9C' };
  for (const category of defaults.categories) {
    const family = /^[FHR] /.test(category.code) ? category.code[0] : 'F';
    assert.equal(category.color, colors[family]);
  }
  assert.deepEqual(validateConfig(defaults).categories, defaults.categories);
});
test('category validation allows spaced names, slashes and umlauts while rejecting markup and alias duplicates', () => {
  for (const code of ['H 1 – Ölspur', 'H E-CALL Y', 'F LKW / F ZUG', 'Lohbergtunnel F Klein', 'Brandsicherheitsdienst']) {
    const config = structuredClone(defaults);
    config.categories = [{ code, label: code, keyword: 'Test', color: '#C83A35' }];
    assert.equal(validateConfig(config).categories[0].code, code);
  }
  const config = structuredClone(defaults);
  config.categories = [{ code: 'F1', label: 'Brand', keyword: 'Brand', color: '#C83A35' }, { code: 'F 1', label: 'Brand', keyword: 'Brand', color: '#C83A35' }];
  assert.throws(() => validateConfig(config), /Invalid category/);
  config.categories = [{ code: '<script>', label: 'Test', keyword: 'Test', color: '#C83A35' }];
  assert.throws(() => validateConfig(config), /Invalid category/);
});
test('upgrades saved incident categories once, preserves team settings and retains the original configuration', async t => {
  const legacy = structuredClone(defaults);
  delete legacy.categoryCatalogVersion;
  legacy.brand = 'Custom department'; legacy.vehicles = ['DLK23/12']; legacy.captionTemplate = 'Custom {fahrzeuge}';
  legacy.categories = [
    { code: 'F1', label: 'Custom fire label', color: '#abcdef', keyword: 'Custom fire keyword' },
    { code: 'R2', label: 'Custom rescue', color: '#abcdef', keyword: 'Custom rescue keyword' },
    { code: 'H SOND', label: 'Custom help', color: '#abcdef', keyword: 'Custom help keyword' },
    { code: 'SONDER', label: 'Custom event', color: '#aabbcc', keyword: 'Custom event' }
  ];
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'einsatzpost-catalog-'));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const raw = JSON.stringify(legacy);
  await fs.writeFile(path.join(dataDir, 'config.json'), raw);
  const first = await fixture(t, token, dataDir);
  const loaded = await (await first.request('/api/config')).json();
  assert.equal(loaded.config.categories.length, 31);
  assert.equal(loaded.config.brand, legacy.brand);
  assert.deepEqual(loaded.config.vehicles, legacy.vehicles);
  assert.equal(loaded.config.captionTemplate, legacy.captionTemplate);
  assert.equal(loaded.config.categories.find(item => item.code === 'F 1').keyword, undefined);
  assert.equal(loaded.config.categories.find(item => item.code === 'F 1').label, 'Custom fire label');
  assert.equal(loaded.config.categories.find(item => item.code === 'H SOND').color, '#235CA1');
  assert.equal(loaded.config.categories.find(item => item.code === 'SONDER').color, '#aabbcc');
  assert.equal(await fs.readFile(path.join(dataDir, 'config.before-category-catalog-v1.json'), 'utf8'), raw);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(dataDir, 'config.json'), 'utf8')), loaded.config);
  const edited = structuredClone(loaded.config);
  edited.categories = edited.categories.filter(item => item.code !== 'R 0');
  assert.equal((await first.request('/api/config', writeOptions(edited, loaded.revision))).status, 200);
  const restarted = await fixture(t, token, dataDir);
  assert.deepEqual((await (await restarted.request('/api/config')).json()).config, edited);
  assert.equal(await fs.readFile(path.join(dataDir, 'config.before-category-catalog-v1.json'), 'utf8'), raw);
});

test('defaults the description color toggle for older settings and rejects invalid values', () => {
  const legacy = structuredClone(defaults);
  delete legacy.descriptionUsesCategoryColor;
  assert.equal(validateConfig(legacy).descriptionUsesCategoryColor, false);
  assert.throws(() => validateConfig({ ...legacy, descriptionUsesCategoryColor: 'yes' }));
});

test('migrates the default text color and rejects invalid configured text colors', () => {
  const legacy = structuredClone(defaults);
  delete legacy.colors.text;
  assert.equal(validateConfig(legacy).colors.text, '#12222B');
  assert.throws(() => validateConfig({ ...legacy, colors: { ...legacy.colors, text: 'white' } }));
});

test('sorts saved categories naturally and upgrades the ladder without changing team content', async t => {
  const saved = structuredClone(defaults);
  saved.categories = [
    { code: 'R 2', label: 'Rescue', color: '#123456' },
    { code: 'F 10', label: 'Large fire', color: '#aabbcc' },
    { code: 'H 2', label: 'Technical', color: '#112233' },
    { code: 'F 2 Y', label: 'Fire rescue', color: '#445566' },
    { code: 'F 2', label: 'Fire', color: '#778899' },
    { code: 'F1', label: 'Small fire', color: '#aabbdd' }
  ];
  saved.vehicles = ['ELW', 'DLAK 23/12', 'DLA-K 23/12', 'HLF20'];
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'einsatzpost-sorted-'));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dataDir, 'config.json'), JSON.stringify(saved));
  const { request } = await fixture(t, token, dataDir);
  const loaded = await (await request('/api/config')).json();
  assert.deepEqual(loaded.config.categories.map(item => item.code), ['F 1', 'F 2', 'F 2 Y', 'F 10', 'H 2', 'R 2']);
  assert.equal(loaded.config.categories[0].label, 'Small fire');
  assert.equal(loaded.config.categories[0].color, '#aabbdd');
  assert.equal(loaded.config.categories.length, saved.categories.length);
  assert.deepEqual(loaded.config.vehicles, ['ELW', 'DLA-K 23/12', 'HLF20']);
  assert.equal(loaded.config.brand, saved.brand);
  assert.deepEqual(loaded.config.background, saved.background);
  const response = await request('/api/config', writeOptions(loaded.config, loaded.revision));
  assert.equal(response.status, 200);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(dataDir, 'config.json'), 'utf8')), loaded.config);
  const restarted = await fixture(t, token, dataDir);
  assert.deepEqual((await (await restarted.request('/api/config')).json()).config, loaded.config);
});

const sampleJpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/4gHYSUNDX1BST0ZJTEUAAQEAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADb/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/2wBDAQMDAwQDBAgEBAgQCwkLEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/wAARCAACAAIDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AJVAA//Z';
const exampleGallery = () => ({
  categories: ['ELW', 'Hilfeleistung'],
  images: [{ title: 'ELW 1', categories: ['ELW', 'Hilfeleistung'], data: sampleJpeg, thumb: sampleJpeg }]
});

test('symbol gallery requires admin, separates binaries, persists and removes both sizes', async t => {
  const first = await fixture(t);
  const { config, revision } = await (await first.request('/api/config')).json();
  const changed = { ...config, gallery: exampleGallery() };
  assert.equal((await first.request('/api/config', writeOptions(changed, revision, 'invalid'))).status, 401);
  const saved = await first.request('/api/config', writeOptions(changed, revision));
  assert.equal(saved.status, 200);
  const result = await saved.json();
  const image = result.config.gallery.images[0];
  assert.match(image.id, /^[0-9a-f]{64}$/);
  assert.deepEqual(Object.keys(image).sort(), ['categories', 'id', 'title']);
  assert.ok(!(await fs.readFile(path.join(first.dataDir, 'config.json'), 'utf8')).includes('base64'));
  const api = await fixture(t, token, first.dataDir);
  const endpoint = '/api/symbols/' + image.id;
  for (const suffix of ['', '/thumb']) {
    const response = await api.request(endpoint + suffix);
    assert.equal(response.headers.get('content-type'), 'image/jpeg');
    assert.equal(Buffer.from(await response.arrayBuffer()).toString('base64'), sampleJpeg.split(',')[1]);
  }
  assert.equal((await api.request(endpoint, { method: 'PUT' })).status, 405);
  const oldClient = await api.request('/api/config', writeOptions({ ...config, brand: 'New brand' }, result.revision));
  const retained = await oldClient.json();
  assert.deepEqual(retained.config.gallery, result.config.gallery);
  assert.equal((await api.request('/api/config', writeOptions(changed, result.revision))).status, 409);
  retained.config.gallery.images = [];
  assert.equal((await api.request('/api/config', writeOptions(retained.config, retained.revision))).status, 200);
  assert.equal((await api.request(endpoint)).status, 404);
  assert.equal((await api.request(endpoint + '/thumb')).status, 404);
  assert.deepEqual(await fs.readdir(path.join(first.dataDir, 'symbols')), []);
});

test('gallery rejects invalid files, missing categories and unregistered image references', async t => {
  const { request } = await fixture(t);
  const { config, revision } = await (await request('/api/config')).json();
  for (const change of [
    gallery => gallery.categories.push(' elw '),
    gallery => gallery.images[0].categories = ['Unknown'],
    gallery => gallery.images[0].categories = [],
    gallery => gallery.images[0].data = 'data:image/jpeg;base64,/9j/AAAA',
    gallery => gallery.images[0].thumb = 'data:image/svg+xml;base64,PHN2Zz4=',
    gallery => gallery.images.push(gallery.images[0]),
    gallery => gallery.images = [{ id: '1'.repeat(64), title: 'Test', categories: ['ELW'] }]
  ]) {
    const gallery = exampleGallery();
    change(gallery);
    assert.equal((await request('/api/config', writeOptions({ ...config, gallery }, revision))).status, 400);
  }
  assert.equal((await request('/api/symbols/not-an-id')).status, 404);
  assert.equal((await (await request('/api/config')).json()).revision, revision);
});

test('gallery category changes and filters preserve the remaining memberships', async () => {
  const { filterImages, changeGroup, removeGroup, importPack } = await import('../public/gallery.js');
  const gallery = exampleGallery();
  changeGroup(gallery, 'ELW', 'Einsatzleitung');
  changeGroup(gallery, '', 'Logistik');
  assert.throws(() => changeGroup(gallery, '', 'logistik'));
  assert.equal(filterImages(gallery.images, 'Einsatzleitung', 'elw').length, 1);
  assert.equal(filterImages(gallery.images, 'Logistik').length, 0);
  removeGroup(gallery, 'Hilfeleistung');
  assert.throws(() => removeGroup(gallery, 'Einsatzleitung'));
  const pack = { ...gallery, format: 'EinsatzPost-1' };
  const imported = importPack({ categories: [], images: [] }, pack);
  assert.deepEqual(imported, gallery);
  assert.deepEqual(importPack(imported, pack), imported);
  assert.throws(() => importPack(imported, { ...pack, images: [{ title: 'Invalid' }] }));
});

test('only admins can save or clear a crest and older clients preserve it across restarts', async t => {
  const { request, dataDir } = await fixture(t);
  const crestData = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAABHNCSVQICAgIfAhkiAAAAAFzUkdCAK7OHOkAAAALSURBVAiZY2BABwAAEgABb/pjtwAAAABJRU5ErkJggg==';
  const { revision } = await (await request('/api/config')).json();
  const config = { ...defaults, crestData };
  assert.equal((await request('/api/config', writeOptions(config, revision, 'wrong'))).status, 401);
  const large = Buffer.from(crestData.split(',')[1], 'base64');
  large.writeUInt32BE(401, 16);
  for (const invalid of [42, 'data:image/svg+xml;base64,YQ==', 'data:image/png;base64,YQ==',
    'data:image/png;base64,' + large.toString('base64'), 'x'.repeat(1000001)]) {
    assert.equal((await request('/api/config', writeOptions({ ...defaults, crestData: invalid }, revision))).status, 400);
  }
  assert.equal((await request('/api/config', writeOptions(config, revision))).status, 200);
  const fresh = await fixture(t, token, dataDir);
  const stored = await (await fresh.request('/api/config')).json();
  assert.equal(stored.config.crestData, crestData);
  const legacy = await (await fresh.request('/api/config', writeOptions(defaults, stored.revision))).json();
  assert.equal(legacy.config.crestData, crestData);
  const cleared = await (await fresh.request('/api/config', writeOptions({ ...defaults, crestData: '' }, legacy.revision))).json();
  assert.equal(cleared.config.crestData, undefined);
});
