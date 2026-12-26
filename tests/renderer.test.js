'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const defaults = require('../config/defaults.json');
const load = () => import('../public/renderer.js');
function context() {
  return {
    font: '700 20px Arial',
    measureText(text) { return { width: [...text].length * parseFloat(this.font.split(' ')[1]) * .6 }; },
    scale() {}, fillRect() {}, save() {}, restore() {}, beginPath() {}, rect() {}, clip() {},
    fillText() {}, moveTo() {}, lineTo() {}, fill() {}, stroke() {}, drawImage() {},
    createLinearGradient() { return { addColorStop() {} }; }
  };
}
test('shrinks text and detects content that cannot fit', async () => {
  const { fitText } = await load(); const ctx = context();
  const box = { width: 400, height: 80, maxSize: 60, minSize: 20, maxLines: 1 };
  const fit = fitText(ctx, 'Anforderung Drehleiter', box);
  assert.equal(fit.overflow, false); assert.ok(fit.size < 60);
  assert.equal(fitText(ctx, 'x'.repeat(150), box).overflow, true);
});
test('crop never exposes space outside the image at either extreme', async () => {
  const { cropGeometry } = await load();
  for (const image of [{ width: 200, height: 1200 }, { width: 1600, height: 300 }]) {
    for (const zoom of [1, 3]) for (const x of [0, 1]) for (const y of [0, 1]) {
      const geometry = cropGeometry(image, { zoom, x, y });
      assert.ok(geometry.x <= 60); assert.ok(geometry.y <= 272);
      assert.ok(geometry.x + geometry.width >= 1020 - .00001);
      assert.ok(geometry.y + geometry.height >= 838 - .00001);
    }
  }
});
test('renders both export sizes and reports description overflow', async () => {
  const { renderPost } = await load();
  const canvas = { getContext: context };
  const state = { number: '124', date: '2026-10-05', time: '18:24', category: 'R1', description: 'Unterstützung des Rettungsdienstes', location: 'Ober-Ramstadt', crop: { x: .5, y: .5, zoom: 1 } };
  assert.deepEqual(renderPost(canvas, state, defaults, null, 1), []);
  assert.equal(canvas.width, 1080); assert.equal(canvas.height, 1350);
  renderPost(canvas, state, defaults, null, 2);
  assert.equal(canvas.width, 2160); assert.equal(canvas.height, 2700);
  assert.ok(renderPost(canvas, { ...state, description: 'W'.repeat(200) }, defaults, null).length > 0);
});
test('contain keeps portrait and landscape images complete and centered', async () => {
  const { cropGeometry } = await load();
  for (const image of [{ width: 600, height: 1200 }, { width: 1800, height: 400 }]) {
    const geometry = cropGeometry(image, { mode: 'contain', x: 0, y: 1, zoom: 3 });
    assert.ok(geometry.x >= 60); assert.ok(geometry.y >= 272);
    assert.ok(geometry.x + geometry.width <= 1020 + .00001);
    assert.ok(geometry.y + geometry.height <= 838 + .00001);
    assert.ok(Math.abs(geometry.width / geometry.height - image.width / image.height) < .00001);
    assert.ok(Math.abs(geometry.x + geometry.width / 2 - 540) < .00001);
    assert.ok(Math.abs(geometry.y + geometry.height / 2 - 555) < .00001);
  }
  const portrait = cropGeometry({ width: 600, height: 1200 }, { mode: 'contain', zoom: 1, x: .5, y: .5 });
  assert.equal(portrait.height, 566);
  assert.equal(portrait.width, 283);
});
test('contain preserves background margins and uses identical geometry in both export resolutions', async () => {
  const { renderPost } = await load();
  for (const scale of [1, 2]) {
    const ctx = context(), fills = [], draws = [], scales = [];
    ctx.fillRect = (...args) => fills.push({ color: ctx.fillStyle, args });
    ctx.drawImage = (...args) => draws.push(args);
    ctx.scale = (...args) => scales.push(args);
    const canvas = { getContext: () => ctx };
    const image = { width: 600, height: 1200 };
    const state = { number: '1', date: '2026-10-05', time: '18:24', category: 'F1', description: 'Kleinbrand', location: 'Ober-Ramstadt', crop: { mode: 'contain', x: .5, y: .5, zoom: 3 } };
    assert.deepEqual(renderPost(canvas, state, defaults, image, scale), []);
    assert.ok(!fills.some(fill => JSON.stringify(fill.args) === '[60,272,960,566]'));
    assert.deepEqual(draws[0], [image, 398.5, 272, 283, 566]);
    assert.deepEqual(scales, [[scale, scale]]);
    assert.equal(canvas.width, 1080 * scale);
    assert.equal(canvas.height, 1350 * scale);
  }
});
test('renders custom backgrounds, selected vehicles, matched header sizes and a yearless date', async () => {
  const { renderPost, dateLabel } = await load();
  assert.equal(dateLabel('2026-10-05'), '05.10.');
  const config = structuredClone(defaults);
  config.colors = { background: '#112233', header: '#eeeeee', footer: '#abcdef' };
  config.vehicles = ['HLF20', 'ELW', 'DLK23/12'];
  for (const scale of [1, 2]) {
    const ctx = context(), fills = [], texts = [];
    ctx.fillRect = (...args) => fills.push({ color: ctx.fillStyle, args });
    ctx.fillText = (...args) => texts.push({ args, color: ctx.fillStyle, font: ctx.font });
    const state = { number: '124', date: '2026-10-05', time: '18:24', category: 'F1', description: 'Kleinbrand', location: 'Ober-Ramstadt', vehicles: ['ELW', 'HLF20', 'UNKNOWN'], crop: { mode: 'contain', x: .5, y: .5, zoom: 1 } };
    assert.deepEqual(renderPost({ getContext: () => ctx }, state, config, null, scale), []);
    for (const color of Object.values(config.colors)) assert.ok(fills.some(fill => fill.color === color));
    const year = texts.find(text => text.args[0] === '2026');
    assert.deepEqual(year.args, ['2026', 1020, 59]); assert.match(year.font, /30px/);
    assert.ok(texts.some(text => JSON.stringify(text.args) === '["05.10.",1020,132]'));
    assert.ok(!texts.some(text => text.args[0] === '05.10.2026'));
    const vehicleLabel = texts.find(text => text.args[0] === 'Fahrzeuge:');
    const vehicleNames = texts.find(text => text.args[0] === 'HLF20 · ELW');
    assert.deepEqual(vehicleLabel.args, ['Fahrzeuge:', 60, 1035]);
    assert.match(vehicleLabel.font, /^700 32px/);
    ctx.font = vehicleLabel.font;
    assert.deepEqual(vehicleNames.args, ['HLF20 · ELW', 60 + ctx.measureText('Fahrzeuge: ').width, 1035]);
    assert.match(vehicleNames.font, /^400 32px/);
    assert.ok(!texts.some(text => text.args[0].includes('UNKNOWN')));
    assert.equal(texts.find(text => text.args[0] === 'Kleinbrand').color, '#12222B');
    assert.equal(year.color, '#12222b');
  }
});
test('preserves portrait margins and a continuous vertical gradient at both export sizes', async () => {
  const { renderPost } = await load();
  const config = structuredClone(defaults);
  config.background.imageData = 'loaded-background';
  config.background.gradientEnabled = true;
  const background = { width: 2000, height: 500 }, photo = { width: 600, height: 1200 };
  for (const scale of [1, 2]) {
    const ctx = context(), draws = [], fills = [], gradients = [];
    ctx.createLinearGradient = (...args) => {
      const gradient = { args, stops: [], addColorStop(offset, color) { this.stops.push([offset, color]); } };
      gradients.push(gradient); return gradient;
    };
    ctx.drawImage = (...args) => draws.push(args);
    ctx.fillRect = (...args) => fills.push({ color: ctx.fillStyle, args });
    const state = { number: '124', date: '2026-10-05', time: '18:24', category: 'F1', description: 'Kleinbrand', location: 'Ober-Ramstadt', crop: { mode: 'contain', x: .5, y: .5, zoom: 1 } };
    assert.deepEqual(renderPost({ getContext: () => ctx }, state, config, photo, scale, background), []);
    assert.equal(draws[0][0], background);
    assert.ok(!fills.some(fill => JSON.stringify(fill.args) === '[40,860,1000,420]'));
    assert.ok(!fills.some(fill => JSON.stringify(fill.args) === '[0,838,1080,442]'));
    assert.equal(gradients.length, 1);
    assert.deepEqual(draws[1], [photo, 398.5, 272, 283, 566]);
    assert.ok(!fills.some(fill => JSON.stringify(fill.args) === '[60,272,960,566]'));
  }
  assert.ok(renderPost({ getContext: context }, { number: '1', date: '', category: 'F1', crop: {} }, config, null).some(warning => warning.includes('Hintergrundbild')));
});

test('header pairs use identical fitted font sizes and the accent bar is 1.5 times thicker', async () => {
  const { renderPost } = await load();
  for (const brand of ['Feuerwehr Ober-Ramstadt', 'Feuerwehr mit einem sehr langen Namen']) {
    const ctx = context(), texts = [], fills = [];
    ctx.fillText = (text, x, y) => texts.push({ text, x, y, font: ctx.font, align: ctx.textAlign });
    ctx.fillRect = (...args) => fills.push(args);
    const state = { number: '123456', date: '2026-10-07', category: 'F1', description: 'Kleinbrand', location: 'Ober-Ramstadt', crop: {} };
    assert.deepEqual(renderPost({ getContext: () => ctx }, state, { ...defaults, brand }, null), []);
    const year = texts.find(item => item.text === '2026');
    const name = texts.find(item => item.text === brand.toUpperCase());
    const date = texts.find(item => item.text === '07.10.');
    const number = texts.find(item => item.text === 'EINSATZ 123456');
    assert.equal(year.font, name.font); assert.equal(year.y, name.y);
    assert.equal(date.font, number.font); assert.equal(date.y, number.y);
    assert.equal(year.align, 'right'); assert.equal(date.align, 'right');
    assert.ok(fills.some(args => JSON.stringify(args) === '[0,0,1080,18]'));
  }
});

test('renders an optional crest centrally with alarm left and location centered right in both export sizes', async () => {
  const { renderPost } = await load();
  const { layout } = await import('../public/layout.js');
  for (const scale of [1, 2]) for (const crest of [null, { width: 80, height: 160 }]) {
    const ctx = context(), texts = [], images = [];
    ctx.drawImage = (...args) => images.push(args);
    ctx.fillText = (text, x, y) => texts.push({ text, x, y, align: ctx.textAlign, font: ctx.font });
    const state = { number: '123', date: '2026-10-07', time: '12:00', duration: '45 Min.', category: 'F1', description: 'Ausgelöste Brandmeldeanlage', location: 'Groß-Bieberau', vehicles: ['HLF20', 'ELW'], crop: {} };
    const config = { ...defaults, vehicles: ['HLF20', 'ELW'] };
    assert.deepEqual(renderPost({ getContext: () => ctx }, state, config, null, scale, null, crest), []);
    assert.ok(!texts.some(item => item.text === 'Brandeinsatz'));
    assert.ok(texts.some(item => item.text === '12:00 Uhr' && item.x === 60 && item.align === 'left'));
    assert.ok(texts.some(item => item.text === 'Groß-Bieberau' && item.x === 870 && item.align === 'center'));
    assert.ok(texts.some(item => item.text === 'EINSATZORT' && item.x === 870 && item.align === 'center'));
    assert.ok(texts.some(item => item.text === 'HLF20 · ELW' && /^400 32px/.test(item.font)));
    assert.ok(!texts.some(item => ['EINSATZDAUER', '45 Min.'].includes(item.text)));
    assert.deepEqual(images, crest ? [[crest, 512, 1152, 56, 112]] : []);
    images.length = 0;
    renderPost({ getContext: () => ctx }, { ...state, postType: 'info', headline: 'Info' }, config, null, scale, null, crest);
    assert.deepEqual(images, []);
  }
  assert.ok(layout.description.height < 146);
  assert.ok(layout.vehicles.maxSize > 20);
  assert.ok(layout.description.y + layout.description.height < layout.vehicles.y);
  assert.equal(layout.keyword, undefined);
  assert.ok(layout.vehicles.y + layout.vehicles.height < 1135);
  assert.ok(layout.location.y + layout.location.height < 1280);
});

test('centers the graphic footer within its safe area at both export resolutions', async () => {
  const { renderPost } = await load();
  for (const scale of [1, 2]) {
    const ctx = context(), texts = [];
    ctx.fillText = (text, x, y) => texts.push({ text, x, y, align: ctx.textAlign });
    const state = { number: '123', date: '2026-10-07', category: 'F1', description: 'Kleinbrand', location: 'Ober-Ramstadt', crop: {} };
    assert.deepEqual(renderPost({ getContext: () => ctx }, state, defaults, null, scale), []);
    const footer = texts.find(item => item.text === defaults.footer);
    assert.equal(footer.x, 540); assert.equal(footer.align, 'center');
  }
});


test('renders every incident tag completely within the photo in both export sizes', async () => {
  const { renderPost } = await load();
  for (const category of defaults.categories) for (const scale of [1, 2]) {
    const ctx = context(), fills = [], texts = [];
    ctx.fillRect = (...args) => fills.push(args);
    ctx.fillText = (text, x, y) => texts.push({ text, x, y, font: ctx.font });
    const state = { number: '123', date: '2026-10-08', category: category.code, description: 'Testeinsatz', location: 'Ober-Ramstadt', crop: {} };
    assert.deepEqual(renderPost({ getContext: () => ctx }, state, defaults, null, scale), []);
    const tag = fills.find(args => args[0] === 84 && args[1] === 752);
    const text = texts.find(item => item.text === category.code);
    assert.ok(tag[0] + tag[2] <= 1020);
    ctx.font = text.font;
    assert.ok(ctx.measureText(text.text).width <= tag[2] - 24);
    assert.equal(text.x, tag[0] + tag[2] / 2);
  }
});

test('wraps long vehicle lists at normal size and applies the optional category description color', async () => {
  const { renderPost } = await load();
  const { layout } = await import('../public/layout.js');
  const vehicles = ['PKW', 'MTW', 'KDOW', 'ELW', 'TLF 20/40 SL', 'DLAK 23/12', 'HLF20', 'LF 16/12', 'GW-L'];
  for (const scale of [1, 2]) for (const enabled of [false, true]) {
    const ctx = context(), texts = [];
    ctx.fillText = (text, x, y) => texts.push({ text, y, font: ctx.font, color: ctx.fillStyle });
    const config = { ...defaults, vehicles, descriptionUsesCategoryColor: enabled };
    const state = { number: '232', date: '2026-10-08', category: 'H EINST Y', description: 'Patientenrettung mittels Drehleiter', vehicles, crop: {} };
    assert.deepEqual(renderPost({ getContext: () => ctx }, state, config, null, scale), []);
    const description = texts.filter(item => item.y >= layout.description.y && item.y < layout.vehicles.y);
    assert.ok(description.every(item => item.color === (enabled ? '#235CA1' : '#12222B')));
    const lines = texts.filter(item => item.y >= layout.vehicles.y && item.y < 1135);
    const [label, ...vehicleLines] = lines;
    assert.equal(label.text, 'Fahrzeuge:');
    assert.equal(vehicleLines.length, 2);
    assert.ok(lines.every(item => /32px/.test(item.font)));
    assert.equal(vehicleLines.map(item => item.text).join(' · '), vehicles.join(' · '));
    assert.ok(vehicleLines.every(item => !item.text.startsWith('·')));
    assert.ok(layout.description.y - (layout.photo.y + layout.photo.height) >= 60);
  }
});

test('uses the configured text color for incident details at both export sizes', async () => {
  const { renderPost } = await load();
  for (const scale of [1, 2]) {
    const ctx = context(), texts = [];
    ctx.getImageData = () => { throw new Error('Explicit colors must not sample the canvas'); };
    ctx.fillText = text => texts.push({ text, color: ctx.fillStyle });
    const config = { ...defaults, colors: { ...defaults.colors, text: '#F7FAFC' }, vehicles: ['HLF20'] };
    const state = { number: '123', date: '2026-10-08', category: 'H 1', description: 'Patientenrettung', time: '12:00', location: 'Ober-Ramstadt', vehicles: ['HLF20'], crop: {} };
    assert.deepEqual(renderPost({ getContext: () => ctx }, state, config, null, scale), []);
    for (const text of ['Patientenrettung', 'Fahrzeuge:', 'HLF20', 'ALARMIERUNG', 'EINSATZORT', '12:00 Uhr', 'Ober-Ramstadt']) {
      assert.equal(texts.find(item => item.text === text).color, '#F7FAFC');
    }
  }
});

test('vehicle wrapping preserves complete abbreviations and warns instead of truncating overflow', async () => {
  const { fitVehicleLines } = await load();
  const { layout } = await import('../public/layout.js');
  const fit = fitVehicleLines(context(), ['PKW', 'MTW', 'KDOW', 'ELW', 'TLF 20/40 SL', 'DLAK 23/12', 'HLF20', 'LF 16/12', 'GW-L'], layout.vehicles);
  assert.equal(fit.lines.length, 2);
  assert.equal(fit.size, 32);
  for (const code of ['TLF 20/40 SL', 'DLAK 23/12', 'LF 16/12']) assert.ok(fit.lines.some(line => line.includes(code)));
  assert.equal(fitVehicleLines(context(), Array(40).fill('LONG VEHICLE 123'), layout.vehicles).overflow, true);

  const ctx = context(), measureText = ctx.measureText;
  ctx.measureText = function (text) {
    const { width } = measureText.call(this, text);
    return { width: this.font.startsWith('700 ') ? width * 1.2 : width };
  };
  ctx.font = '400 32px Arial';
  const width = ctx.measureText('Fahrzeuge: HLF20 · ELW').width;
  const fitted = fitVehicleLines(ctx, ['HLF20', 'ELW'], { ...layout.vehicles, width });
  assert.equal(fitted.size, 32);
  assert.deepEqual(fitted.lines, ['Fahrzeuge: HLF20', 'ELW']);
});

test('informative posts render with optional images and notes at both resolutions without incident data', async () => {
  const { renderPost } = await load();
  const { infoLayout } = await import('../public/layout.js');
  for (const scale of [1, 2]) for (const image of [null, { width: 1600, height: 900 }]) for (const infoText of ['', 'Am Samstag ab 14 Uhr.\nWir freuen uns auf euch!']) {
    const ctx = context(), texts = [], images = [];
    ctx.fillText = (text, x, y) => texts.push({ text, x, y, color: ctx.fillStyle });
    ctx.drawImage = (...args) => images.push(args);
    const canvas = { getContext: () => ctx };
    const state = { postType: 'info', headline: 'Tag der offenen Tür', infoText, number: '999', date: '2026-10-19', description: 'Incident only', category: 'F 1', vehicles: ['HLF20'], crop: { x: .5, y: .5, zoom: 1 } };
    const config = { ...defaults, colors: { ...defaults.colors, text: '#334455' }, vehicles: ['HLF20'], descriptionUsesCategoryColor: true };
    assert.deepEqual(renderPost(canvas, state, config, image, scale), []);
    assert.equal(canvas.width, 1080 * scale); assert.equal(canvas.height, 1350 * scale);
    assert.equal(images.length, image ? 1 : 0);
    assert.ok(texts.some(item => item.text === 'INFORMATION'));
    assert.ok(texts.some(item => item.text === config.footer));
    const headline = texts.find(item => item.text === state.headline);
    assert.equal(headline.y, infoLayout(Boolean(image)).headline.y);
    assert.equal(headline.color, '#334455');
    assert.ok(!texts.some(item => /EINSATZ|ALARMIERUNG|Fahrzeuge|DEIN EINSATZBILD|2026|Incident only|F 1/.test(item.text)));
    if (infoText) {
      assert.ok(texts.some(item => item.text === 'Am Samstag ab 14 Uhr.'));
      assert.ok(texts.some(item => item.text === 'Wir freuen uns auf euch!'));
    }
    const boxes = infoLayout(Boolean(image));
    assert.ok(boxes.headline.y + boxes.headline.height < boxes.text.y);
    assert.ok(boxes.text.y + boxes.text.height < 1280);
  }
});

test('informative text overflow is reported and old vehicle selections normalize to the current code', async () => {
  const { renderPost } = await load();
  const { normalizeVehicleCode } = await import('../public/categories.js');
  assert.equal(normalizeVehicleCode('DLAK 23/12'), 'DLA-K 23/12');
  assert.equal(normalizeVehicleCode('DLA-K 23/12'), 'DLA-K 23/12');
  assert.equal(normalizeVehicleCode('HLF20'), 'HLF20');
  for (const field of ['headline', 'infoText']) {
    const state = { postType: 'info', headline: 'Hinweis', [field]: 'W'.repeat(3000), crop: {} };
    assert.ok(renderPost({ getContext: context }, state, defaults, null).length > 0);
  }
});

test('multiline descriptions support both alignments with readable line spacing at both export sizes', async () => {
  const { fitText, fitVehicleLines, renderPost, dateLabel } = await load();
  const { layout, infoLayout } = await import('../public/layout.js');
  assert.equal(dateLabel('2026-10-12'), '12.10.');
  assert.equal(dateLabel(''), 'Datum auswählen');
  const box = { width: 300, height: 96, maxSize: 40, minSize: 20, maxLines: 2, lineHeight: 1.5 };
  const fit = fitText(context(), 'First line\nSecond line', box);
  assert.equal(fit.overflow, false);
  assert.ok(fit.lines.length * fit.size * box.lineHeight <= box.height);
  assert.ok(fit.size < box.maxSize);
  const vehicles = ['PKW', 'MTW', 'KDOW', 'ELW', 'TLF 20/40 SL', 'DLA-K 23/12', 'HLF20', 'LF 16/12', 'GW-L'];
  const vehicleFit = fitVehicleLines(context(), vehicles, { ...layout.vehicles, height: 70 });
  assert.equal(vehicleFit.overflow, false);
  assert.ok(vehicleFit.lines.length * vehicleFit.size * layout.vehicles.lineHeight <= 70);
  for (const scale of [1, 2]) for (const descriptionAlignment of [undefined, 'center', 'left']) {
    const ctx = context(), texts = [];
    ctx.fillText = (text, x, y) => texts.push({ text, x, y, align: ctx.textAlign, font: ctx.font });
    const state = { number: '123', date: '2026-10-12', category: 'F 1', description: 'Patientenrettung\nmittels Drehleiter', descriptionAlignment, vehicles, crop: {} };
    assert.deepEqual(renderPost({ getContext: () => ctx }, state, { ...defaults, vehicles }, null, scale), []);
    const description = texts.filter(item => ['Patientenrettung', 'mittels Drehleiter'].includes(item.text));
    assert.equal(description.length, 2);
    const size = parseFloat(description[0].font.split(' ')[1]);
    assert.equal(description[1].y - description[0].y, size * layout.description.lineHeight);
    for (const line of description) {
      assert.equal(line.align, descriptionAlignment ?? 'center');
      assert.equal(line.x, descriptionAlignment === 'left' ? 60 : 540);
    }
    const lines = texts.filter(item => item.font.startsWith('400 ') && item.y >= layout.vehicles.y && item.y < layout.vehicles.y + layout.vehicles.height);
    assert.equal(lines.length, 2);
    assert.equal(lines[1].y - lines[0].y, 32 * layout.vehicles.lineHeight);
    assert.ok(lines.every(item => item.font.startsWith('400 ')));
  }
  for (const hasImage of [false, true]) assert.equal(infoLayout(hasImage).text.lineHeight, 1.5);
});

test('editor initially selects high quality PNG export', () => {
  const html = require('node:fs').readFileSync(require.resolve('../public/index.html'), 'utf8');
  const resolution = html.match(/<select id="resolution">([\s\S]*?)<\/select>/)[1];
  assert.match(resolution, /<option value="2" selected>/);
  assert.doesNotMatch(resolution, /<option value="1" selected>/);
  assert.match(html, /<select id="file-format"><option value="image\/png">/);
});

test('letter spacing participates in fitting, wrapping, tags and both export sizes', async () => {
  const { fitText, fitVehicleLines, renderPost } = await load();
  const { layout } = await import('../public/layout.js');
  function trackedContext() {
    const ctx = context();
    ctx.measureText = function (text) {
      const count = [...text].length, size = parseFloat(this.font.split(' ')[1]);
      return { width: count * (size * .6 + parseFloat(this.letterSpacing || 0)) };
    };
    return ctx;
  }
  const box = { width: 250, height: 100, minSize: 12, maxSize: 40, maxLines: 1 };
  const plain = fitText(trackedContext(), 'RETTUNGSDIENST', { ...box, letterSpacing: 0 });
  const ctx = trackedContext(), spaced = fitText(ctx, 'RETTUNGSDIENST', box);
  assert.ok(spaced.size < plain.size);
  assert.equal(parseFloat(ctx.letterSpacing), spaced.size * .035);
  assert.ok(ctx.measureText('RETTUNGSDIENST').width <= box.width);
  const vehicles = ['PKW', 'MTW', 'KDOW', 'ELW', 'TLF 20/40 SL', 'DLA-K 23/12', 'HLF20', 'LF 16/12', 'GW-L'];
  const vehicleCtx = trackedContext(), vehicleFit = fitVehicleLines(vehicleCtx, vehicles, layout.vehicles);
  assert.equal(vehicleFit.overflow, false);
  assert.ok(vehicleFit.lines.every(line => vehicleCtx.measureText(line).width <= layout.vehicles.width));
  for (const scale of [1, 2]) for (const category of defaults.categories) {
    const ctx = trackedContext(), texts = [], fills = [];
    ctx.fillText = (text, x, y) => texts.push({ text, x, y, font: ctx.font, spacing: parseFloat(ctx.letterSpacing) });
    ctx.fillRect = (...args) => fills.push(args);
    const state = { number: '123', date: '2026-10-20', category: category.code, description: 'Türöffnung für den Rettungsdienst', vehicles, time: '21:06', location: 'Ober-Ramstadt', crop: {} };
    assert.deepEqual(renderPost({ getContext: () => ctx }, state, { ...defaults, vehicles }, null, scale), []);
    const description = texts.filter(item => item.y >= layout.description.y && item.y < layout.vehicles.y);
    assert.ok(description.length > 0);
    assert.ok(description.every(item => item.spacing === parseFloat(item.font.split(' ')[1]) * .04));
    assert.ok(texts.filter(item => item.text.startsWith('Fahrzeuge:')).every(item => item.spacing > 0));
    const tag = fills.find(args => args[0] === 84 && args[1] === 752);
    const text = texts.find(item => item.text === category.code);
    ctx.font = text.font; ctx.letterSpacing = text.spacing + 'px';
    assert.ok(ctx.measureText(text.text).width <= tag[2] - 24);
    assert.ok(tag[0] + tag[2] <= 1020);
  }
});

test('keeps umlauts inside the clip in the category, description and vehicle rows', async () => {
  const { renderPost } = await load();
  const config = { ...defaults, vehicles: ['ÖL'] };
  for (const scale of [1, 2]) {
    const ctx = context(), drawn = [];
    let clip;
    ctx.rect = (x, y, w, h) => { clip = { top: y, bottom: y + h }; };
    ctx.measureText = function (text) {
      const size = parseFloat(this.font.split(' ')[1]);
      return { width: text.length * size * .5, actualBoundingBoxAscent: /Ö/.test(text) ? 5 : 0, actualBoundingBoxDescent: size };
    };
    ctx.fillText = (text, x, y) => {
      if (!text.includes('Ö')) return;
      assert.ok(y - 5 > clip.top && y + ctx.measureText(text).actualBoundingBoxDescent < clip.bottom);
      drawn.push(text);
    };
    const state = { category: 'H 1 – Ölspur', description: 'Ölschlieren', vehicles: ['ÖL'], crop: {} };
    assert.deepEqual(renderPost({ getContext: () => ctx }, state, config, null, scale), []);
    assert.deepEqual(drawn, ['H 1 – Ölspur', 'Ölschlieren', 'ÖL']);
  }
});

test('icon layout retains header and photo, reflows optional fields and wraps vehicle names', async t => {
  const { renderPost } = await load();
  const { iconLayout } = await import('../public/layout.js');
  const previous = global.Path2D;
  global.Path2D = class { constructor(path) { assert.match(path, /^M/); } };
  t.after(() => { if (previous) global.Path2D = previous; else delete global.Path2D; });
  const fleet = ['MTW', 'HLF 20', 'DLA-K 23/12', 'LF 10', 'GW-L 2', 'KdoW', 'TLF 20/40 SL'];
  const config = { ...defaults, vehicles: fleet, descriptionUsesCategoryColor: true };
  for (const scale of [1, 2]) for (const crest of [null, { width: 160, height: 80 }]) for (const vehicles of [[], fleet]) {
    const ctx = context(), texts = [], icons = [], images = [];
    ctx.drawImage = (...args) => images.push(args);
    const boxes = iconLayout(!!crest, vehicles.length > 0);
    ctx.translate = (x, y) => icons.push([x, y]);
    ctx.fillText = (text, x, y) => texts.push({ text, x, y, font: ctx.font, color: ctx.fillStyle });
    const state = { number: '191', date: '2026-12-23', category: 'H 1 – Ölspur', incidentLayout: 'icons',
      description: 'Ölschlieren im Stadtgebiet', time: '11:57', location: 'Stadtgebiet', vehicles, crop: {} };
    const draw = () => renderPost({ getContext: () => ctx }, state, config, null, scale, null, crest);
    assert.deepEqual(draw(), []);
    const find = value => texts.find(item => item.text === value);
    assert.equal(find('EINSATZ 191').x, 60);
    assert.equal(find('23.12.').x, 1020);
    assert.ok(find(state.category).y < 838);
    assert.equal(find(state.description).x, 540);
    assert.equal(find(state.description).color, '#235CA1');
    assert.match(find(state.description).font, /IBM Plex Sans/);
    assert.equal(find('11:57 Uhr').x, boxes.time.center);
    assert.equal(find('Stadtgebiet').x, boxes.location.center);
    assert.equal(boxes.time.center + boxes.location.center, 1080);
    assert.equal(find('ALARMIERUNG').y, find('EINSATZORT').y);
    assert.equal(find('11:57 Uhr').font, find('Stadtgebiet').font);
    assert.equal(find('EINSATZDAUER'), undefined);
    assert.deepEqual(images, crest ? [[crest, 488, boxes.centerY - 26, 104, 52]] : []);
    if (crest) {
      assert.ok(boxes.description.y + boxes.description.height <= boxes.crest.y);
      assert.ok(boxes.time.x + boxes.time.width < boxes.crest.x);
      assert.ok(boxes.location.x > boxes.crest.x + boxes.crest.size);
      if (vehicles.length) assert.ok(boxes.crest.y + boxes.crest.size < boxes.divider);
    }
    assert.equal(!!find('FAHRZEUGE'), !!vehicles.length);
    assert.equal(icons.length, 2 + Number(!!vehicles.length));
    if (vehicles.length) {
      const lines = texts.filter(item => item.y >= boxes.vehicles.y && item.y < 1280 && item.font.startsWith('400 '));
      assert.ok(lines.every(item => item.x === 540));
      assert.equal(lines.length, 2);
      assert.equal(lines.map(item => item.text).join(' · '), fleet.join(' · '));
    }
    texts.length = 0;
    state.location = 'Ober-Ramstadt Nieder-Ramstädter Straße';
    assert.deepEqual(draw(), []);
    const place = texts.filter(item => item.x === boxes.location.center);
    assert.equal(place.length, 2);
    assert.equal(place.map(item => item.text).join(' '), state.location);
    assert.equal(find('ALARMIERUNG').y, find('EINSATZORT').y);
    assert.ok(place[1].y < (vehicles.length ? boxes.divider : 1280));
    texts.length = 0;
    state.descriptionAlignment = 'left';
    draw();
    assert.equal(find(state.description).x, 60);
    state.incidentLayout = 'original';
    texts.length = icons.length = 0;
    draw();
    assert.equal(find(state.description).x, 60);
    assert.equal(icons.length, 0);
    assert.doesNotMatch(find(state.description).font, /IBM Plex Sans/);
  }
});
