// Shows an evaluation as bars plus a sentence worked out from the numbers.
import { el } from './dom.js';
import { local, pick, t } from './i18n.js';
import { verdict } from './verdict.js';

export function showResult(box, env, scores) {
  if (!scores) return box.replaceChildren();
  const { champion, random, without } = scores;
  const name = (id) => pick(env.sensors.find((s) => s.id === id).label);
  const show = (v) => local(env.metric.format(v));
  const metric = pick(env.metric.label);
  const { level, times, needs, hinders, steady } = verdict(scores, env.metric.margin);

  const key = times ? 'verdictTimes' : { better: 'verdictBetter', slight: 'verdictSlight', same: 'verdictSame', worse: 'verdictWorse' }[level];
  const sentences = [t(key, { a: show(champion), b: show(random), metric, x: times && local(times.toFixed(times < 10 ? 1 : 0)) })];
  if (level === 'better') {
    if (needs) sentences.push(t('needs', { s: name(needs), v: show(without[needs]) }));
    else if (steady) sentences.push(t('needsNone'));
    if (hinders) sentences.push(t('hinders', { s: name(hinders), v: show(without[hinders]) }));
  }

  const top = Math.max(champion, random, ...Object.values(without), 1e-6);
  const row = (label, value, kind) =>
    el('tr', { className: kind },
      el('th', { scope: 'row' }, label),
      el('td', {}, el('i', { style: `width:${(value / top) * 100}%` })),
      el('td', {}, show(value)),
    );
  box.replaceChildren(
    el('p', { className: `verdict ${level}` }, sentences.join(' ')),
    el('table', {},
      row(t('yours'), champion, 'yours'),
      row(t('random'), random, 'random'),
      ...Object.entries(without).map(([id, v]) => row(t('without', { s: name(id) }), v, 'without')),
    ),
    el('p', { className: 'note' }, t('measured', { metric })),
  );
}
