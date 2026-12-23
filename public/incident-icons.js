// Tabler Icons, outline set. MIT license in tabler-license.txt.
// https://github.com/tabler/tabler-icons/tree/main/icons/outline
const paths = {
  'clock': 'M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0 M12 7v5l3 3',
  'stopwatch': 'M5 13a7 7 0 1 0 14 0a7 7 0 0 0 -14 0 M14.5 10.5l-2.5 2.5 M17 8l1 -1 M14 3h-4',
  'map-pin': 'M9 11a3 3 0 1 0 6 0a3 3 0 0 0 -6 0 M17.657 16.657l-4.243 4.243a2 2 0 0 1 -2.827 0l-4.244 -4.243a8 8 0 1 1 11.314 0',
  'firetruck': 'M3 17a2 2 0 1 0 4 0a2 2 0 1 0 -4 0 M15 17a2 2 0 1 0 4 0a2 2 0 1 0 -4 0 M7 18h8m4 0h2v-6a5 5 0 0 0 -5 -5h-1l1.5 5h4.5 M12 18v-11h3 M3 17l0 -5l9 0 M3 9l18 -6 M6 12l0 -4'
};

export function drawIncidentIcon(ctx, name, x, y, size, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 24, size / 24);
  ctx.strokeStyle = color;
  ctx.lineWidth = name === 'firetruck' ? 1.15 : 1.5;
  ctx.lineJoin = ctx.lineCap = 'round';
  ctx.stroke(new Path2D(paths[name]));
  ctx.restore();
}
