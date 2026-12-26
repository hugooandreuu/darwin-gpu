// The panel that defines the experiment: senses, actions, brain size and rewards.
import { $, choice, el, refill } from './dom.js';
import { count, local, pick, t } from './i18n.js';

const SIZES = [4, 8, 12, 24];

/** What a change costs once there is something trained. */
export const pendingText = ({ generation: n }) => t(!n ? 'pendingLoaded' : n === 1 ? 'pendingOne' : 'pending', { n: count(n) });

/** Draws the panel for a session. `onBuild(options)` is called when new brains are needed, or with null to give up on the ones it asked for last, `onReward()` when a reward moves. */
export function showExperiment(session, onBuild, onReward) {
  const { env, lab } = session;
  const { sensors, actions, hidden } = lab.options;
  // What is chosen and not applied yet lasts as long as the session: the panel is drawn again when the language changes, for one.
  const draft = (session.draft ??= { sensors: [...sensors], actions: [...actions], hidden });

  const valid = () => draft.sensors.length > 0 && draft.actions.length > 0;
  const nothingToLose = () => lab.generation === 0 && !session.loaded;
  const showPending = () => {
    const now = [draft.sensors, draft.actions, draft.hidden];
    const same = now.every((v, i) => [...[v].flat()].sort().join() === [...[[sensors, actions, hidden][i]].flat()].sort().join());
    $('pending').hidden = same || (valid() && nothingToLose());
    $('pending-text').textContent = valid() ? pendingText(lab) : t('needOne');
    $('apply').hidden = !valid();
  };
  const changed = () => {
    // Even if it is the same: it may be undoing a change that is still being built.
    onBuild(valid() && nothingToLose() ? draft : null);
    showPending();
  };
  if ($('pending').contains(document.activeElement)) $('experiment-title').focus(); // its button is about to go
  showPending();
  $('apply').onclick = () => onBuild(draft);
  $('undo').onclick = () => {
    session.draft = null;
    onBuild(null); // it may be waiting for an exam to end
    showExperiment(session, onBuild, onReward);
  };

  const switches = (list, key) =>
    list.map(({ id, label, hint }) =>
      el('label', { className: 'switch' },
        el('span', {}, pick(label), ...(hint ? [el('small', {}, pick(hint))] : [])),
        el('input', {
          type: 'checkbox',
          checked: draft[key].includes(id),
          name: id,
          onchange: (e) => {
            draft[key] = e.target.checked ? [...draft[key], id] : draft[key].filter((x) => x !== id);
            changed();
          },
        }),
      ),
    );
  refill($('sensors'), ...switches(env.sensors, 'sensors'));
  refill($('actions'), ...switches(env.actions, 'actions'));

  const sizes = [...new Set([...SIZES, hidden])].sort((a, b) => a - b);
  const showSizes = () =>
    choice($('size'), sizes.map((n) => ({ value: n, label: String(n), 'aria-label': t('neurons', { n }) })), draft.hidden, (n) => {
      draft.hidden = n;
      showSizes();
      changed();
    });
  showSizes();

  refill($('rewards'), ...env.rewards.map((r) => slider(r, lab.rewards, onReward)));
}

/** A slider that fills from zero: to the right it rewards, to the left it punishes. */
function slider({ id, label, min, max }, rewards, onReward) {
  const at = (v) => `${((v - min) / (max - min)) * 100}%`;
  const value = el('output');
  // The label would name the <output>, which comes first, and leave the slider without a name.
  const input = el('input', { 'aria-label': pick(label), type: 'range', min, max, step: (max - min) / 40, name: id, oninput: () => (set(+input.value), onReward()) });
  const set = (v) => {
    rewards[id] = v;
    const word = t(v > 0 ? 'prize' : v < 0 ? 'penalty' : 'ignored');
    value.textContent = v ? `${word} ${local(Math.abs(+v.toFixed(2)))}` : word;
    input.setAttribute('aria-valuetext', value.textContent);
    input.style.setProperty('--from', at(Math.min(0, v)));
    input.style.setProperty('--to', at(Math.max(0, v)));
    input.style.setProperty('--zero', at(0));
    input.style.setProperty('--fill', v < 0 ? 'var(--blue)' : 'var(--orange)');
  };
  input.value = rewards[id];
  set(rewards[id]);
  return el('label', { className: 'slider' }, el('span', {}, pick(label)), value, input);
}
