# Darwin GPU

Train your own tiny neural network by evolution, on your GPU, in the browser. Nothing to install.

Preview: not published yet. Run it locally with `npm start`.

![Thousands of drones that taught themselves to fly through a circuit of rings](docs/drone.png)

You choose what the AI can sense, what it can do and what it gets rewarded for. Thousands of copies try, the best have children with small mutations, and the behaviour appears on its own. Then you test your AI against random ones and download it.

## Run it

```
npm start            # http://localhost:5173
```

It needs a browser with WebGPU. There are no dependencies and no build step; Node is only used for the local server and the tests.

## Results

Three runs per challenge with the default settings, 60 generations, 8,192 agents. Each champion is tested in worlds that were not used to train or choose it.

| Challenge | Champion | Random brains | Without its key sense |
|---|---|---|---|
| Creatures: meals each | 67–71 | 17 | 27–28 (no smell of food) |
| Rocket: good landings | 97–98% | 0% | 0% (no velocity) |
| Racing drone, in 3D: rings crossed | 19.6–20.6 | 0.06 | 0–2 (no view of the ring after the next) |

Training takes about 3 seconds for the creatures and 1 second for the rocket or the drone on an RTX 5070 at full speed. `npm run test:gpu` repeats all of this.

The rocket and drone runs are repeatable from their seed. The creatures are not exactly: when two reach the same food, the GPU decides who eats it.

The drone is a simplified one: a rigid body with thrust, drag and turning rates that take a moment to respond, and no wind, motors or battery. It has not flown outside this page.

## How it works

Every agent has a network with one hidden layer (110 to 244 weights by default). Each step, a compute shader senses the world, runs all the networks and moves everybody. When a generation ends:

1. The GPU returns how much of each reward every agent collected. They come back separately, so changing what you reward takes effect at once.
2. The CPU ranks them. The best 1% survive untouched and the best 10% have children.
3. The GPU copies and mutates the brains, and everybody starts again from a new place.

A good score can be luck, or come from living off the others. So the champion is chosen among 16 finalists, each one in a new world full of its own copies, and the final test uses other worlds again. Switching off one sense at a time shows which ones it really uses.

| Folder | What it does |
|---|---|
| `src/engine/` | Simulation, evolution, testing and export. Knows nothing about any challenge |
| `src/envs/` | One file per challenge |
| `src/render/` | How each challenge is drawn |
| `src/ui/` | The page |

## Add a challenge

Write one file in `src/envs/` with its sensors, actions, rewards and three WGSL functions (`env_init`, `env_sense` and `env_step`), add it to `src/envs/index.js` and give it a drawing in `src/render/`. The engine generates the rest of the shader. [`lander.js`](src/envs/lander.js) is the short example: it was added without changing the engine. For a 3D one, [`drone.js`](src/envs/drone.js) and its drawing use the camera in [`space.js`](src/render/space.js).

## Use your AI somewhere else

The ONNX file takes `observation` (`[batch, inputs]`) and returns `action` (`[batch, outputs]`, from -1 to 1). The order of the inputs is in the `sensors` metadata of the file.

```python
import onnxruntime as ort
action = ort.InferenceSession("brain.onnx").run(["action"], {"observation": x})[0]
```

## Tests

```
npm test             # selection, networks, files and the contract of each challenge
npm run test:gpu     # trains and tests every challenge in Chrome, on the real GPU
node test/ui.mjs     # uses the page like a person would, and leaves screenshots
node test/onnx.mjs   # compares the export with onnxruntime (needs Python)
```

## Limits

- Small networks without memory: they react to what they sense now.
- Evolution works well for problems this size. For large networks, gradient methods are the right tool.
- On phones it has only been tried in an emulator.
