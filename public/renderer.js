import { normalizeCategoryCode } from './categories.js';
import { layout, infoLayout, iconLayout } from './layout.js?v=20261226-balanced';
import { drawIncidentIcon } from './incident-icons.js?v=20261226-crest';
import { drawBackground } from './background.js';
const fontFamily = 'Arial, Helvetica, sans-serif';
const vehicleLabel = 'Fahrzeuge:';
function setTextFont(ctx, size, weight, box = {}) {
  ctx.font = weight + ' ' + size + 'px ' + (box.family || fontFamily);
  // Resolve tracking at the fitted size so measuring and drawing stay identical.
  ctx.letterSpacing = (box.letterSpacing ?? size * (box.letterSpacingEm ?? .035)) + 'px';
}
export function wrapText(ctx, text, width) {
  if (String(text).includes('\n')) return String(text).split('\n').flatMap(line => line.trim() ? wrapText(ctx, line, width) : ['']);
  const lines = []; let line = '';
  for (const word of String(text).trim().split(/\s+/)) {
    if (ctx.measureText(word).width > width) {
      if (line) { lines.push(line); line = ''; }
      let part = '';
      for (const char of word) {
        if (ctx.measureText(part + char).width > width && part) { lines.push(part); part = ''; }
        part += char;
      }
      line = part;
    } else if (ctx.measureText(line ? line + ' ' + word : word).width > width) {
      lines.push(line); line = word;
    } else line = line ? line + ' ' + word : word;
  }
  if (line) lines.push(line);
  return lines;
}
export function fitText(ctx, text, box, weight = 700) {
  for (let size = box.maxSize; size >= box.minSize; size--) {
    setTextFont(ctx, size, weight, box);
    const lines = box.maxLines === 1 ? [String(text)] : wrapText(ctx, text, box.width);
    if (lines.length <= box.maxLines && lines.length * size * (box.lineHeight ?? 1.2) <= box.height && lines.every(line => ctx.measureText(line).width <= box.width)) return { size, lines, overflow: false };
  }
  setTextFont(ctx, box.minSize, weight, box);
  return { size: box.minSize, lines: wrapText(ctx, text, box.width).slice(0, box.maxLines), overflow: true };
}
// The top baseline is the top of the em box. Accents may extend above it.
// Keep the original position where possible and move the entire block together.
function textOrigin(ctx, lines, box, step) {
  const metrics = lines.map(line => ctx.measureText(line));
  if (!Number.isFinite(metrics[0]?.actualBoundingBoxAscent)) return box.y;
  const above = Math.ceil(metrics[0].actualBoundingBoxAscent);
  const below = (lines.length - 1) * step + Math.ceil(metrics.at(-1)?.actualBoundingBoxDescent ?? step);
  const top = above + 1;
  const bottom = box.height - below - 1;
  return box.y + (box.middle ? Math.round((top + bottom) / 2) : Math.max(top, Math.min(0, bottom)));
}
function drawText(ctx, text, box, color, warnings, weight = 700) {
  const fit = fitText(ctx, text, box, weight);
  if (fit.overflow) warnings.push('Text ist zu lang: „' + String(text).slice(0, 45) + '…“');
  ctx.save(); ctx.beginPath(); ctx.rect(box.x, box.y, box.width, box.height); ctx.clip();
  ctx.fillStyle = color; ctx.textBaseline = 'top';
  if (box.contrast) { ctx.shadowColor = readableColor(color) + '99'; ctx.shadowBlur = 2; }
  ctx.textAlign = box.align || 'left';
  const x = box.align === 'right' ? box.x + box.width : box.align === 'center' ? box.x + box.width / 2 : box.x;
  const step = fit.size * (box.lineHeight ?? 1.2);
  const y = textOrigin(ctx, fit.lines, box, step);
  fit.lines.forEach((line, i) => ctx.fillText(line, x, y + i * step));
  ctx.restore();
  return fit;
}
export function fitVehicleLines(ctx, vehicles, box) {
  // Wrap between complete vehicle abbreviations; keep separators inside each line.
  for (let size = box.maxSize; size >= box.minSize; size--) {
    setTextFont(ctx, size, 700, box);
    const prefixWidth = box.separateLabel ? 0 : ctx.measureText(vehicleLabel + ' ').width;
    setTextFont(ctx, size, 400, box);
    const measureLine = (text, index) => ctx.measureText(text).width + (index === 0 ? prefixWidth : 0);
    const lines = [];
    let line = '';
    for (const vehicle of vehicles) {
      const candidate = line ? line + ' · ' + vehicle : vehicle;
      if (line && measureLine(candidate, lines.length) > box.width) {
        lines.push(line); line = vehicle;
      } else line = candidate;
    }
    lines.push(line);
    if (lines.length <= box.maxLines && lines.length * size * (box.lineHeight ?? 1.2) <= box.height && lines.every((text, index) => measureLine(text, index) <= box.width)) {
      if (!box.separateLabel) lines[0] = vehicleLabel + ' ' + lines[0];
      return { size, lines, prefixWidth, overflow: false };
    }
  }
  return { size: box.minSize, lines: [], overflow: true };
}
function drawVehicles(ctx, vehicles, box, warnings) {
  const { size, lines, prefixWidth, overflow } = fitVehicleLines(ctx, vehicles, box);
  if (overflow) {
    warnings.push('Zu viele Fahrzeuge für zwei Zeilen. Bitte weniger Fahrzeuge auswählen.');
    return;
  }
  ctx.save(); ctx.beginPath(); ctx.rect(box.x, box.y, box.width, box.height); ctx.clip();
  ctx.fillStyle = box.color; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  if (box.contrast) { ctx.shadowColor = readableColor(box.color) + '99'; ctx.shadowBlur = 2; }
  const y = textOrigin(ctx, lines, box, size * (box.lineHeight ?? 1.2));
  if (box.separateLabel) {
    ctx.textAlign = 'center';
    setTextFont(ctx, size, 400, box);
    lines.forEach((line, i) => ctx.fillText(line, box.x + box.width / 2, y + i * size * box.lineHeight));
    ctx.restore();
    return;
  }
  setTextFont(ctx, size, 700, box);
  ctx.fillText(vehicleLabel, box.x, y);
  setTextFont(ctx, size, 400, box);
  ctx.fillText(lines[0].slice(vehicleLabel.length + 1), box.x + prefixWidth, y);
  lines.slice(1).forEach((line, index) => ctx.fillText(line, box.x, y + (index + 1) * size * (box.lineHeight ?? 1.2)));
  ctx.restore();
}
export function cropGeometry(image, crop) {
  const box = layout.photo, iw = image.naturalWidth || image.width, ih = image.naturalHeight || image.height;
  if (crop.mode === 'contain') {
    const scale = Math.min(box.width / iw, box.height / ih);
    const width = iw * scale, height = ih * scale;
    return { x: box.x + (box.width - width) / 2, y: box.y + (box.height - height) / 2, width, height };
  }
  const scale = Math.max(box.width / iw, box.height / ih) * crop.zoom;
  const width = iw * scale, height = ih * scale;
  return { x: box.x - (width - box.width) * crop.x, y: box.y - (height - box.height) * crop.y, width, height };
}
export function dateLabel(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.slice(5).split('-').reverse().join('.') + '.' : 'Datum auswählen';
}
function readableColor(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  return r * .2126 + g * .7152 + b * .0722 > .179 ? '#12222b' : '#ffffff';
}
export function renderPost(canvas, state, config, image, scale = 1, backgroundImage = null, crestImage = null) {
  canvas.width = layout.width * scale; canvas.height = layout.height * scale;
  const ctx = canvas.getContext('2d'); ctx.scale(scale, scale);
  const info = state.postType === 'info';
  const warnings = [], category = config.categories.find(item => item.code === normalizeCategoryCode(state.category)) || config.categories[0];
  const colors = { background: '#F8F7F3', header: '#142831', footer: '#142831', text: '#12222B', ...config.colors };
  const textColor = colors.text, headerText = readableColor(colors.header), footerText = readableColor(colors.footer);
  drawBackground(ctx, layout.width, layout.height, colors.background, { ...config.background, gradientAngle: 90 }, backgroundImage);
  if (config.background?.imageData && !backgroundImage) warnings.push('Hintergrundbild konnte noch nicht geladen werden.');
  ctx.fillStyle = colors.header; ctx.fillRect(0, 0, layout.width, 245);
  ctx.fillStyle = info ? colors.footer : category.color; ctx.fillRect(0, 0, layout.width, 18);
  const brand = drawText(ctx, config.brand.toUpperCase(), { x: 60, y: 59, width: 690, height: 45, maxSize: 30, minSize: 14, maxLines: 1, letterSpacingEm: .05 }, headerText, warnings);
  if (info) {
    drawText(ctx, 'INFORMATION', { x: 60, y: 132, width: 960, height: 65, maxSize: 52, minSize: 24, maxLines: 1 }, headerText, warnings);
  } else {
    const validDate = /^\d{4}-\d{2}-\d{2}$/.test(state.date);
    drawText(ctx, validDate ? state.date.slice(0, 4) : '—', { x: 800, y: 59, width: 220, height: 45, maxSize: brand.size, minSize: brand.size, maxLines: 1, align: 'right' }, headerText, warnings);
    const number = drawText(ctx, 'EINSATZ ' + (state.number || '—'), { x: 60, y: 132, width: 570, height: 65, maxSize: 52, minSize: 24, maxLines: 1 }, headerText, warnings);
    drawText(ctx, validDate ? dateLabel(state.date) : '—', { x: 690, y: 132, width: 330, height: 65, maxSize: number.size, minSize: number.size, maxLines: 1, align: 'right' }, headerText, warnings);
  }
  const photo = layout.photo;
  ctx.save(); ctx.beginPath(); ctx.rect(photo.x, photo.y, photo.width, photo.height); ctx.clip();
  if (image) {
    // Let the configured background show through beside contained images.
    const crop = cropGeometry(image, state.crop);
    ctx.drawImage(image, crop.x, crop.y, crop.width, crop.height);
  }
  else if (!info) {
    const gradient = ctx.createLinearGradient(60, 270, 1020, 838);
    gradient.addColorStop(0, '#254551'); gradient.addColorStop(1, '#10252e');
    ctx.fillStyle = gradient; ctx.fillRect(photo.x, photo.y, photo.width, photo.height);
    ctx.fillStyle = '#ffffff0c';
    for (let i = -3; i < 10; i++) { ctx.beginPath(); ctx.moveTo(i * 180, 272); ctx.lineTo(i * 180 + 400, 838); ctx.lineTo(i * 180 + 480, 838); ctx.lineTo(i * 180 + 80, 272); ctx.fill(); }
    ctx.fillStyle = '#d6e4e6'; ctx.textAlign = 'center'; ctx.font = '700 40px ' + fontFamily; ctx.fillText('DEIN EINSATZBILD', 540, 537);
    ctx.font = '400 25px ' + fontFamily; ctx.fillText('Bild hinzufügen · Ausschnitt wählen', 540, 580); ctx.textAlign = 'left';
  }
  ctx.restore();
  if (info) {
    const boxes = infoLayout(Boolean(image));
    const contrast = Boolean(backgroundImage || config.background?.gradientEnabled);
    drawText(ctx, state.headline || 'Deine Überschrift', { ...boxes.headline, contrast }, textColor, warnings);
    if ((state.infoText || '').trim()) drawText(ctx, state.infoText.trim(), { ...boxes.text, contrast }, textColor, warnings, 400);
  } else {
    setTextFont(ctx, 32, 700);
    const tagWidth = Math.min(photo.width - 48, Math.max(126, Math.ceil(ctx.measureText(category.code).width) + 48));
    ctx.fillStyle = category.color; ctx.fillRect(84, 752, tagWidth, 62);
    drawText(ctx, category.code, { x: 96, y: 765, width: tagWidth - 24, height: 40, maxSize: 32, minSize: 14, maxLines: 1, align: 'center' }, readableColor(category.color), warnings);
    const vehicles = (config.vehicles || []).filter(code => (state.vehicles || []).includes(code));
    const contrast = Boolean(backgroundImage || config.background?.gradientEnabled);
    const titleColor = config.descriptionUsesCategoryColor ? category.color : textColor;
    if (config.crestData && !crestImage) warnings.push('Stadtwappen konnte nicht geladen werden. Bitte in den Einstellungen prüfen.');
    const drawDetails = state.incidentLayout === 'icons' ? drawIconDetails : drawOriginalDetails;
    drawDetails(ctx, state, vehicles, titleColor, textColor, contrast, warnings, crestImage);
  }
  ctx.fillStyle = colors.footer; ctx.fillRect(0, 1280, 1080, 70);
  drawText(ctx, config.footer, { x: 60, y: 1302, width: 960, height: 28, maxSize: 21, minSize: 13, maxLines: 1, align: 'center' }, footerText, warnings, 400);
  return warnings;
}

function drawCrest(ctx, image, box) {
  if (!image) return;
  const width = image.naturalWidth || image.width, height = image.naturalHeight || image.height;
  const scale = box.size / Math.max(width, height);
  const w = width * scale, h = height * scale;
  ctx.drawImage(image, box.x + (box.size - w) / 2, box.y + (box.size - h) / 2, w, h);
}

function drawOriginalDetails(ctx, state, selectedVehicles, titleColor, textColor, contrast, warnings, crestImage) {
  // The chosen team text color takes precedence over automatic background sampling.
  const bodyBox = box => ({ ...box, contrast, color: textColor });
  const description = { ...bodyBox(layout.description), align: state.descriptionAlignment === 'left' ? 'left' : 'center' };
  drawText(ctx, state.description || 'Kurzbeschreibung des Einsatzes', description, titleColor, warnings);
  if (selectedVehicles.length) drawVehicles(ctx, selectedVehicles, bodyBox(layout.vehicles), warnings);
  const detailsColor = bodyBox(layout.time).color;
  ctx.strokeStyle = detailsColor; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(60, 1135); ctx.lineTo(1020, 1135); ctx.stroke();
  const label = { contrast, y: 1155, height: 30, maxSize: 22, minSize: 18, maxLines: 1, letterSpacingEm: .05 };
  drawText(ctx, 'ALARMIERUNG', { ...label, x: layout.time.x, width: layout.time.width }, detailsColor, warnings);
  drawText(ctx, 'EINSATZORT', { ...label, x: layout.location.x, width: layout.location.width, align: 'center' }, detailsColor, warnings);
  drawText(ctx, state.time ? state.time + ' Uhr' : '—', bodyBox(layout.time), bodyBox(layout.time).color, warnings);
  drawCrest(ctx, crestImage, layout.crest);
  drawText(ctx, state.location || 'Einsatzort', bodyBox(layout.location), bodyBox(layout.location).color, warnings, 600);
}

function drawIconDetails(ctx, state, vehicles, titleColor, textColor, contrast, warnings, crestImage) {
  const boxes = iconLayout(Boolean(crestImage), vehicles.length > 0);
  const body = { family: '"IBM Plex Sans", ' + fontFamily, letterSpacingEm: .01, contrast, color: textColor };
  const title = { ...body, ...boxes.description, align: state.descriptionAlignment === 'left' ? 'left' : 'center' };
  drawText(ctx, state.description || 'Kurzbeschreibung des Einsatzes', title, titleColor, warnings);
  // Center the icon and label as a single unit, independently of the value length.
  const heading = (center, y, icon, label) => {
    const box = { ...body, maxSize: 23, minSize: 23, maxLines: 1, height: 32, middle: true, letterSpacingEm: .05 };
    setTextFont(ctx, box.maxSize, 700, box);
    const width = Math.ceil(ctx.measureText(label).width) + 2;
    const size = icon === 'firetruck' ? 42 : 36;
    const gap = 8, x = center - (width + gap + size) / 2;
    drawIncidentIcon(ctx, icon, x, y - size / 2, size, textColor);
    drawText(ctx, label, { ...box, x: x + size + gap, y: y - box.height / 2, width }, textColor, warnings);
  };
  const time = state.time ? state.time + ' Uhr' : '—';
  const location = state.location || 'Einsatzort';
  const value = { ...body, align: 'center', middle: true, maxSize: 38, minSize: 30, maxLines: 1, height: 48 };
  // Reserve some space around short place names. Long ones can use both full lines.
  const single = fitText(ctx, location, { ...value, width: boxes.location.width - 40 });
  const twoLines = single.overflow;
  const headingY = boxes.centerY - (twoLines ? 40 : 26);
  const place = { ...value, ...boxes.location, y: headingY + 22, minSize: 18, maxSize: single.size };
  if (twoLines) Object.assign(place, { height: 76, maxSize: 32, maxLines: 2, lineHeight: 1.18 });
  heading(boxes.time.center, headingY, 'clock', 'ALARMIERUNG');
  heading(boxes.location.center, headingY, 'map-pin', 'EINSATZORT');
  const fitted = drawText(ctx, location, place, textColor, warnings);
  drawText(ctx, time, { ...value, ...boxes.time, y: place.y, height: place.height, maxSize: Math.max(30, fitted.size) }, textColor, warnings);
  drawCrest(ctx, crestImage, boxes.crest);
  if (!vehicles.length) return;
  ctx.strokeStyle = textColor;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(layout.margin, boxes.divider);
  ctx.lineTo(layout.width - layout.margin, boxes.divider);
  ctx.stroke();
  heading(layout.width / 2, boxes.divider + 40, 'firetruck', 'FAHRZEUGE');
  drawVehicles(ctx, vehicles, { ...body, ...boxes.vehicles }, warnings);
}
