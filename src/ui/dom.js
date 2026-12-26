import { t } from './i18n.js';

export const calm = matchMedia('(prefers-reduced-motion: reduce)');
export const $ = (id) => document.getElementById(id);

/** Creates an element. Children that are strings become text, never HTML. */
export function el(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k in e ? (e[k] = v) : e.setAttribute(k, v);
  e.append(...children);
  return e;
}

/** Replaces the controls of a box; whoever is using the keyboard stays on the same one. */
export function refill(box, ...children) {
  const used = box.contains(document.activeElement) && document.activeElement;
  const id = used && (used.dataset.value ?? used.name);
  box.replaceChildren(...children);
  if (id) [...box.querySelectorAll('button, input')].find((e) => (e.dataset.value ?? e.name) === id)?.focus({ preventScroll: true });
}

/** A row of buttons where exactly one is pressed. `options` is [{value, label}]. */
export function choice(box, options, current, onPick) {
  refill(
    box,
    ...options.map(({ value, label, ...props }) =>
      el('button', { 'aria-pressed': String(value === current), onclick: () => onPick(value), 'data-value': value, ...props }, label),
    ),
  );
}
/** Copies a link; where that is not allowed, as in some browsers inside other apps, shows it to be copied by hand. Call it straight from the click. */
export function copy(link, done) {
  const show = () => prompt(t('copy'), link);
  if (navigator.clipboard) navigator.clipboard.writeText(link).then(done, show);
  else show();
}
export const press = (box, value) => {
  for (const b of box.children) b.setAttribute('aria-pressed', String(b.dataset.value === String(value)));
};
