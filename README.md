# Darwin GPU

Thousands of little simulated drones learn to fly through rings, by trial and error, right in your web browser.

**[Open darwin-gpu.pages.dev](https://darwin-gpu.pages.dev)**. Nothing to install. It needs a browser with WebGPU.

![A swarm of thousands of drones flying through a circuit of rings](docs/swarm.webp)

## In 30 seconds

1. **Fly.** "Fly one yourself" puts you at the controls against the house drone, with keys, mouse, a finger or a gamepad. The first circuit is the same for everybody all day. Win and the next one is waiting: see how many you can win in a row. R starts the lap again and M turns the sound off.
2. **Watch.** The drones start training as soon as the page opens. The first ones barely fly; each generation, the best ones have children with small random changes. This is not a video: it runs on your graphics card. If your system asks for reduced motion, the page waits for you to press play.
3. **Ride a drone.** The button moves the camera onto one of them.
4. **Race.** When your best drone completes at least 48 of 64 test circuits, a "Race it" button appears.
5. **Challenge a friend.** After a race, copy a link and send it. Your friend sees your drone, or the lap that you flew by hand, and can try to beat it.

![The front page: the swarm, the number of drones still flying and the history of generations](docs/drone.png)

## The race and the challenge

A race is one lap of 8 rings between your drone and a rival: at first the house drone, trained by this same code for 35 generations. Training waits, untouched, while you watch.

![A race between your drone and the house drone](docs/race.png)

"Challenge a friend" makes a link ending in `#race=dg1.…`. The link itself carries the drone's brain (its network weights and which senses and actions it uses), the circuit and, if you type one, your name. All of it is in the part after `#`, which browsers do not send to the server, so the challenge is not stored anywhere by the page. Your best laps, your streak and the sound setting stay in your browser. Anyone who has the link can read it. On another graphics card the times may change a little.

## The laboratory

The page opens on the drone race, but there are three challenges: the racing drone, a rocket that has to land and creatures that look for food. In the laboratory (`#laboratory`) you choose what the AI can sense, what it can do and what it gets rewarded for. Then you test your AI against random ones and download it.

## Run it

```
npm start            # http://localhost:5173
```

It needs a browser with WebGPU. There are no dependencies and no build step; Node is only used for the local server and the tests.

## Results

What we saw in six runs per challenge (seeds 1 to 6) with the default settings, 60 generations, 8,192 agents. The creatures never repeat exactly, so theirs were run several times. Each champion is tested in worlds that were not used to train or choose it.

| Challenge | Champion | Best of the first generation | Random brains | Same champion with one sense blocked |
|---|---|---|---|---|
| Creatures: meals each | 67–72 | 63–67 | 17 | 21–28 (smell of food) |
| Rocket: good landings | 94–98% | 1–7% | 0% | 0% (velocity) |
| Racing drone, in 3D: rings in a row | 10.5–12.3 | 0.3–0.6 | 0 | 0 (view of the next ring) |

The best of the first generation is a random brain nobody has evolved, chosen among 8,192 by what the table measures, whatever you reward. If the one the champion descends from does better in the exam, it takes that place. The rocket and the drone do learn: no random brain comes close. The creatures learn little: some random brains are already good at eating, and evolving them added between 2 and 8 meals in 21 runs. An earlier version had one run where it added none; if that happens, `npm run test:gpu` fails and says so. Most of the distance to 17 comes from choosing well. The page says "has learned" from 5 meals on, so with creatures it depends on the run.

Blocking a sense means feeding it zeros, which the network may never have met in training. So the last column shows that the champion depends on that sense, not how well one trained without it would do. It is one example per challenge: the rocket and the drone also fall close to zero without some of the others.

`npm run test:gpu` repeats the first three runs, and `npm run test:gpu -- "seed=4"` any other. Without drawing anything, those 60 generations take about 3 seconds for the creatures, 2 for the drone and 1 for the rocket on a laptop RTX 5070. The page goes slower on purpose, so you can watch the curve grow.

On the same machine, the rocket and drone runs are repeatable from their seed. The creatures are not exactly: when two reach the same food, the GPU decides who eats it.

"Rings in a row" counts the rings crossed per attempt, and a crash starts a new attempt. An earlier version counted rings per drone, and evolution found the loophole: cross the first ring or two, crash and start again at the beginning. It scored about 20 while managing little more than one ring per attempt, so both the measure and the cost of a crash changed.

The drone is a simplified one: a rigid body with thrust, drag and turning rates that take a moment to respond, and no wind, motors or battery. Only its centre counts: a propeller may go through a ring or the ground without a crash. It has not flown outside this page.

## How it works

Every agent has a network with one hidden layer (110 to 244 weights by default). Each step, a compute shader senses the world, runs all the networks and moves everybody. When a generation ends:

1. The GPU returns how much of each reward every agent collected. They come back separately, so changing what you reward takes effect at once.
2. The CPU ranks them. The best 1% survive untouched and the best 10% have children.
3. The GPU copies and mutates the brains, and everybody starts again from a new place. In the drone race a child has two parents, and takes each neuron whole from one or the other.

A good score can be luck, or come from living off the others. So the champion is chosen among 16 finalists, each one in a new world full of its own copies, and the final test uses other worlds again. The best of the first generation goes through the same test, but it is chosen by what the challenge measures and not by your rewards: otherwise, moving them could make it look worse than it was. The ancestor of your champion takes the same test, and the higher of the two is the one to beat, so an AI that does no better than the brain it came from has not learned. With two parents only one line of ancestors is followed, so the brain of the first generation that most resembles your champion takes the test too. Only an AI that beats it clearly is said to have learned. If you start from a brain you loaded, there is no such comparison: its first generation is already evolved. Switching off one sense at a time shows which ones it really uses.

| Folder | What it does |
|---|---|
| `src/engine/` | Simulation, evolution, testing and export. Knows nothing about any challenge |
| `src/envs/` | One file per challenge |
| `src/render/` | How each challenge is drawn |
| `src/ui/` | The page |

## Add a challenge

Write one file in `src/envs/` with its sensors, actions, rewards and three WGSL functions (`env_init`, `env_sense` and `env_step`), add it to `src/envs/index.js`, give it a drawing in `src/render/` listed in `scenes` ([`renderer.js`](src/render/renderer.js)) and add it to `CHALLENGES` in `test/ui.mjs`. The engine generates the rest of the shader. [`lander.js`](src/envs/lander.js) is the short example. For a 3D one, [`drone.js`](src/envs/drone.js) and its drawing use the camera in [`space.js`](src/render/space.js).

## Use your AI somewhere else

The ONNX file takes `observation` (`[batch, inputs]`) and returns `action` (`[batch, outputs]`, from -1 to 1). The `sensors` and `actions` metadata of the file give their order by name, not their sizes or units. To feed it from your own program you have to compute the same numbers as `env_sense` in the file of the challenge ([`src/envs/`](src/envs)), with the same scales, and apply the actions as `env_step` does.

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
- On phones it has only been tried in an emulator. There, one finger scrolls the page, so the 3D camera turns but does not tilt.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Security reports: [SECURITY.md](SECURITY.md). Changes: [CHANGELOG.md](CHANGELOG.md).

## Licence

[MIT](LICENSE).
