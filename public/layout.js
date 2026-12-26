// Positions use the 1080 x 1350 base coordinate system.
export const layout = Object.freeze({
  width: 1080, height: 1350, margin: 60,
  photo: { x: 60, y: 272, width: 960, height: 566 },
  description: { x: 60, y: 901, width: 960, height: 108, maxSize: 54, minSize: 28, maxLines: 2, lineHeight: 1.25, letterSpacingEm: .04 },
  vehicles: { x: 60, y: 1035, width: 960, height: 80, maxSize: 32, minSize: 18, maxLines: 2, lineHeight: 1.25 },
  location: { x: 720, y: 1199, width: 300, height: 76, maxSize: 36, minSize: 18, maxLines: 2, lineHeight: 1.3, align: 'center' },
  time: { x: 60, y: 1199, width: 300, height: 76, maxSize: 36, minSize: 20, maxLines: 1 },
  duration: { x: 380, y: 1199, width: 320, height: 76, maxSize: 36, minSize: 18, maxLines: 2, lineHeight: 1.3, align: 'center' }
});

export function infoLayout(hasImage) {
  return hasImage ? {
    headline: { x: 60, y: 898, width: 960, height: 128, maxSize: 56, minSize: 28, maxLines: 3, lineHeight: 1.3 },
    text: { x: 60, y: 1062, width: 960, height: 190, maxSize: 34, minSize: 22, maxLines: 7, lineHeight: 1.5 }
  } : {
    headline: { x: 60, y: 400, width: 960, height: 300, maxSize: 80, minSize: 32, maxLines: 6, lineHeight: 1.3 },
    text: { x: 60, y: 760, width: 960, height: 450, maxSize: 44, minSize: 26, maxLines: 14, lineHeight: 1.5 }
  };
}

// The template shares its header, photo, category tag and footer with the original.
export function iconLayout(hasDuration, hasVehicles) {
  const count = hasDuration ? 3 : 2;
  const stride = 972 / count;
  const icon = hasDuration ? 56 : 72;
  const inset = hasDuration ? 64 : 80;
  const top = hasVehicles ? 1004 : 1052;
  const column = index => {
    const x = layout.margin + stride * index;
    const text = { x: x + inset, width: stride - inset - 12 };
    return {
      icon: [x - 6, top + 32 - icon / 2, icon],
      label: { ...text, y: top, height: 32, maxSize: 24, minSize: 17, maxLines: 1, letterSpacingEm: .025 },
      value: { ...text, y: top + 34, height: 80, maxSize: 40, minSize: 18, maxLines: 2, lineHeight: 1.25 }
    };
  };
  return {
    description: { ...layout.description, y: hasVehicles ? 854 : 880, height: 134, maxSize: 56, letterSpacingEm: .01, middle: true },
    time: column(0), duration: hasDuration ? column(1) : null, location: column(count - 1),
    divider: 1128,
    vehicleIcon: [50, 1152, 98],
    vehicles: { ...layout.vehicles, x: 162, width: 858, y: 1148, height: 106, maxSize: 34, middle: true }
  };
}
