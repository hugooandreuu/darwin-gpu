// The learning curve, drawn like the paper of a chart recorder.
const PAPER = '#f4e6cd';
const INK = '#33211a';
const ORANGE = '#d9540b';
export const FONT = 'Bahnschrift, "DIN Alternate", "Avenir Next Condensed", "Roboto Condensed", sans-serif';

/** A round number at or above `v`, easy to cut in four. */
function roundUp(v) {
  const p = 10 ** Math.floor(Math.log10(v));
  return p * [1, 2, 4, 6, 8, 10].find((m) => m * p >= v * 0.9999);
}

/**
 * @param box {x, y, width, height} where to draw; `unit` is the size of one text pixel
 * @param data {values, top, format, title, first, empty}; `top` caps the scale (1 for percentages)
 */
export function drawChart(ctx, { x, y, width, height, unit }, { values, top, format, title, first, empty }) {
  const text = (s, tx, ty, size, colour, align = 'left', weight = 400, room) => {
    ctx.font = `${weight} ${size * unit}px ${FONT}`;
    ctx.fillStyle = colour;
    ctx.textAlign = align;
    ctx.fillText(s, tx, ty, room);
  };
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, width, height);

  const span = Math.max(20, roundUp(Math.max(1, values.length - 1)));
  const label = (v) => format(v).replace(/[.,]0$/, '');
  const peak = roundUp(values.reduce((a, b) => Math.max(a, b), 1e-3) * 1.05);
  let high = top ? Math.min(top, peak) : peak;
  while ((!top || high < top) && new Set([0, high / 2, high].map(label)).size < 3 && high < 10)
    high = top ? Math.min(top, roundUp(high * 1.5)) : roundUp(high * 1.5);
  const left = 46 * unit, right = width - 64 * unit, up = 38 * unit, down = height - 30 * unit;
  const px = (g) => left + ((right - left) * g) / span;
  const py = (v) => down - ((down - up) * v) / high;

  // Printed grid, with a sprocket hole at every generation mark.
  ctx.lineWidth = unit;
  for (let i = 0; i <= 20; i++) {
    const gx = px((span * i) / 20);
    ctx.strokeStyle = ORANGE;
    ctx.globalAlpha = i % 5 ? 0.16 : 0.42;
    ctx.beginPath();
    ctx.moveTo(gx, up);
    ctx.lineTo(gx, down);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#1b1512';
    ctx.beginPath();
    ctx.arc(gx, height - 7 * unit, 2.6 * unit, 0, 7);
    ctx.fill();
    if (i % 5 === 0) text(String(Math.round((span * i) / 20)), gx, down + 13 * unit, 11, INK, 'center');
  }
  for (let i = 0; i <= 4; i++) {
    const v = (high * i) / 4;
    ctx.globalAlpha = i % 2 ? 0.16 : 0.42;
    ctx.beginPath();
    ctx.moveTo(left, py(v));
    ctx.lineTo(right, py(v));
    ctx.stroke();
    ctx.globalAlpha = 1;
    if (i % 2 === 0 && values.length) text(label(v), left - 7 * unit, py(v) + 4 * unit, 11, INK, 'right');
  }

  text(title, left, 22 * unit, 14, INK, 'left', 600);
  if (!values.length) {
    text(empty, width / 2, (up + down) / 2, 14, INK, 'center', 400, width - 16 * unit);
    ctx.restore();
    return;
  }

  // Where it started, to compare at a glance.
  ctx.strokeStyle = INK;
  ctx.setLineDash([4 * unit, 4 * unit]);
  ctx.globalAlpha = 0.55;
  ctx.beginPath();
  ctx.moveTo(left, py(values[0]));
  ctx.lineTo(right, py(values[0]));
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
  if (values.length > 5) text(first, right, py(values[0]) + (py(values[0]) > down - 16 * unit ? -5 : 13) * unit, 11, INK, 'right');

  ctx.lineWidth = 2.2 * unit;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  values.forEach((v, g) => ctx[g ? 'lineTo' : 'moveTo'](px(g), py(v)));
  ctx.stroke();

  // The pen.
  const [hx, hy] = [px(values.length - 1), py(values.at(-1))];
  ctx.fillStyle = ORANGE;
  ctx.beginPath();
  ctx.arc(hx, hy, 5 * unit, 0, 7);
  ctx.fill();
  text(format(values.at(-1)), width - 12 * unit, 27 * unit, 24, ORANGE, 'right', 600);
  ctx.restore();
}
