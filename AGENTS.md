# Working on Darwin GPU

Plain ES modules and WGSL: no dependencies, no build step. Keep it that way.

## One change, one pull request

- Branch from `main`. One subject per PR, with a screenshot when something on the page changes.
- Someone who did not write it reviews it: another model or a person. Hugo merges.

## Check it on the real page

GitHub runs `npm test`, but it has no GPU. Before opening the PR, run once whatever your change touches:

| You touched | Run |
|---|---|
| Anything | `npm test` |
| `src/engine/`, `src/envs/` | `npm run test:gpu` |
| `src/engine/onnx.js`, `src/engine/net.js` | `node test/onnx.mjs` |
| `src/ui/`, `src/render/`, `index.html` | `node test/ui.mjs`, then look at the screenshots in `test/gpu/out/` |

- Say in the PR which ones you ran and what is left unchecked.
- A failing check is not fixed by relaxing it, adding a wait or retrying until it passes. After three failed attempts, stop and ask.
- The page has to stay smooth on a laptop: the simulation gets `GPU_BUDGET` ms per frame (`src/ui/main.js`).

## Rules of the code

- The engine knows nothing about any challenge. If a new one needs a change in `src/engine/`, explain why in the PR.
- Never claim that an AI has learned without comparing it with random brains in worlds it has not seen.
- Every text on the page goes in `src/ui/i18n.js`, in Spanish and English.
- Do not copy code from projects without a licence or with a GPL one.
