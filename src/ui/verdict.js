// Reads the numbers of an evaluation. No texts and no page here, so it can be tested alone.

const GAP = 0.1; // differences under 10% are treated as noise

/**
 * @param r what Lab.evaluate returns
 * @param margin advantage over chance, in the units of the metric, from which it counts as having learned
 * @returns {{level:'worse'|'same'|'slight'|'better', times:number|null, needs:string|null, hinders:string|null, steady:boolean}}
 *   `steady` when blocking any one sense changes nothing
 */
export function verdict({ champion, random, without }, margin = 0) {
  const above = champion > random * (1 + GAP) + 0.01;
  const level = above ? (champion - random >= margin ? 'better' : 'slight') : champion < random * (1 - GAP) - 0.01 ? 'worse' : 'same';
  const ranked = Object.entries(without).sort((a, b) => a[1] - b[1]);
  const [worst, best] = [ranked[0], ranked.at(-1)];
  return {
    level,
    // "Times more" only means something when chance scores something too.
    times: level === 'better' && random > margin / 2 && champion / random >= 1.5 ? champion / random : null,
    needs: worst && champion - worst[1] > Math.max(champion * GAP, margin / 2) ? worst[0] : null,
    hinders: best && best[1] > champion * (1 + GAP) + 0.01 ? best[0] : null,
    steady: ranked.length > 0 && ranked.every(([, v]) => Math.abs(champion - v) <= champion * GAP + 0.01),
  };
}
