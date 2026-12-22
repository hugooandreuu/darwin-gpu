// The network of one agent, live: senses on the left, neurons in the middle, actions on the right.
import { offsets } from '../engine/net.js';
import { pick } from './i18n.js';

const NS = 'http://www.w3.org/2000/svg';
const [IN, MID, OUT, WIDTH] = [156, 222, 288, 332];
const ROW = 19;

const add = (parent, tag, props, text) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(props)) e.setAttribute(k, v);
  if (text) e.textContent = text;
  return parent.appendChild(e);
};
const colour = (v) => (v >= 0 ? 'var(--orange)' : 'var(--blue)');

/** "Left, ahead and right" → its three parts, to name each input of a sensor. */
const parts = (hint, size) => {
  const list = hint.toLowerCase().split(/, | y | and /);
  return list.length === size ? list : Array.from({ length: size }, (_, i) => String(i + 1));
};

export class BrainView {
  constructor(svg) {
    this.svg = svg;
  }

  /** Lays out the drawing for a laboratory. Call it again when the language changes. */
  build({ env, options, shape }) {
    const { svg } = this;
    svg.replaceChildren();
    const lines = add(svg, 'g', {});
    let y = 12;
    const inputs = [];
    for (const s of env.sensors.filter((x) => options.sensors.includes(x.id))) {
      const names = s.size > 1 ? parts(pick(s.hint), s.size) : [pick(s.label)];
      if (s.size > 1) {
        add(svg, 'text', { x: IN - 12, y: y + 4, class: 'group' }, pick(s.label));
        y += ROW - 3;
      }
      for (const name of names) {
        add(svg, 'text', { x: IN - 12, y: y + 4 }, name);
        inputs.push([IN, y]);
        y += ROW;
      }
      y += 5;
    }
    const height = Math.max(y, 150);
    svg.setAttribute('viewBox', `0 0 ${WIDTH} ${height}`);
    const column = (n, x) => Array.from({ length: n }, (_, i) => [x, ((i + 0.5) * height) / n]);
    const hidden = column(shape.hidden, MID);
    const outputs = column(shape.outputs, OUT);

    // Same order as the weights: every hidden neuron's inputs, then every output's.
    this.links = [];
    for (const h of hidden) for (const i of inputs) this.links.push(add(lines, 'path', { d: `M${i}L${h}` }));
    for (const o of outputs) for (const h of hidden) this.links.push(add(lines, 'path', { d: `M${h}L${o}` }));
    const dots = (list, r) => list.map(([cx, cy]) => add(svg, 'circle', { cx, cy, r }));
    this.inputs = dots(inputs, 5.5);
    this.hidden = dots(hidden, Math.min(6, (height / shape.hidden) * 0.4));
    this.outputs = dots(outputs, 8);

    const slots = env.actions.filter((a) => options.actions.includes(a.id));
    this.gauges = slots.map((a, i) => {
      const [, cy] = outputs[i];
      // One word per line at the end, so that it stays clear of the neurons.
      const [, start, end] = pick(a.label).match(/^(?:(.*) )?(\S+)$/);
      if (start) add(svg, 'text', { x: WIDTH - 4, y: cy - 28 }, start);
      add(svg, 'text', { x: WIDTH - 4, y: cy - 14 }, end);
      add(svg, 'rect', { x: OUT - 28, y: cy + 14, width: 56, height: 4, class: 'track' });
      return add(svg, 'rect', { x: OUT, y: cy + 14, width: 0, height: 4 });
    });
    this.shape = shape;
  }

  /** @param seen what Lab.inspect returns */
  update({ weights, input, hidden, output }) {
    const o = offsets(this.shape);
    const { inputs: I, hidden: H } = this.shape;
    this.links.forEach((line, k) => {
      const first = k < o.hiddenBias;
      const weight = first ? weights[k] : weights[k - o.hiddenBias + o.out];
      const signal = weight * (first ? input[k % I] : hidden[(k - o.hiddenBias) % H]);
      line.style.stroke = colour(signal);
      line.style.strokeWidth = 0.4 + Math.min(Math.abs(weight), 3) * 0.6;
      line.style.strokeOpacity = 0.07 + 0.75 * Math.min(1, Math.abs(signal));
    });
    const fill = (dots, values) =>
      dots.forEach((dot, k) => {
        dot.style.fill = colour(values[k]);
        dot.style.fillOpacity = Math.min(1, Math.abs(values[k]));
      });
    fill(this.inputs, input);
    fill(this.hidden, hidden);
    fill(this.outputs, output);
    this.gauges.forEach((bar, k) => {
      bar.setAttribute('x', OUT + Math.min(0, output[k]) * 28);
      bar.setAttribute('width', Math.abs(output[k]) * 28);
      bar.style.fill = colour(output[k]);
    });
  }
}
