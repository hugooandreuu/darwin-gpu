# Contributing

Bug reports and new challenges are welcome.

## Run it

You need Node 22 or newer and a browser with WebGPU. There are no dependencies and no build step; keep it that way.

```
npm start            # http://localhost:5173
```

## Check your change

GitHub runs `npm test`, but it has no GPU. Run what your change touches:

| You touched | Run |
|---|---|
| Anything | `npm test` |
| `src/engine/`, `src/envs/` | `npm run test:gpu` |
| `src/engine/onnx.js`, `src/engine/net.js` | `node test/onnx.mjs` (needs Python) |
| `src/ui/`, `src/render/`, `index.html` | `node test/ui.mjs`, then look at the screenshots in `test/gpu/out/` |

`npm run test:gpu` and `node test/ui.mjs` use Chrome and your graphics card. If a check fails, do not relax it, add a wait or retry until it passes.

## Add a challenge

1. One file in `src/envs/` with its sensors, actions, rewards, texts in English and Spanish, and three WGSL functions: `env_init`, `env_sense` and `env_step`. `src/envs/lander.js` is a short example.
2. Add it to `src/envs/index.js`.
3. Add its drawing in `src/render/` and list it in `scenes` in `src/render/renderer.js`.
4. Add it to `CHALLENGES` in `test/ui.mjs`.

The engine knows nothing about any challenge. If yours needs a change in `src/engine/`, explain why.

## Pull requests

- Branch from `main`, one subject per pull request, with a screenshot if the page changes.
- Say which checks you ran and what is left unchecked.
- Page texts go in `src/ui/i18n.js` (or in the challenge file), in English and Spanish.
- Never claim that an AI has learned without comparing it with random brains in worlds it has not seen.
- Do not copy code from projects without a licence or with a GPL one.
