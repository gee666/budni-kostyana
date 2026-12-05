# Будни Костяна

A pixel-art arcade about keeping an AI pipeline alive. Kostyan builds a conveyor of AI agents, tests and guardrails, and the office does its best to break it.

It runs in the browser with no backend and no build step. There are no image or audio files in the repo. Sprites, the office background, the Cyrillic bitmap font, sound effects and music are all generated in JavaScript at runtime.

## How to play

Tasks ride the conveyor from the backlog to prod. An AI agent on the way raises a task's value, and more agents mean more points per task. Agents also plant bugs, and sometimes one goes rogue and starts producing hallucinations. A bug or hallucination that reaches prod costs stability. At zero stability prod is down and the run ends.

| Trouble | What helps |
| --- | --- |
| Bugs | Linter, unit tests, E2E tests and the validator each knock points off a bug as it passes. Click a bug and Kostyan squashes it by hand. |
| Rogue agent | Click the agent to re-prompt it. A guardrail placed after the agents cuts hallucinations down in the meantime. |
| Junior Vitalik | He swaps modules, disables checks or pushes past review. Click him to send him away, or write docs. Fresh docs make juniors leave on their own. Docs go stale. |
| Budget cut, SLA squeeze | The limit drops for a while. Remove modules before the boss's timer runs out, or he pulls the most expensive ones himself. |
| Meetings | Kostyan leaves and the pipeline is on its own. Click or press Space to nod, which ends the meeting sooner. |
| Flaky tests, legacy merge | Click the broken checker to repair it. Keep the checkers in order for the wave of bugs. |

Every module costs budget and adds latency, and latency slows the belt. Order matters. A checker only sees what the agents before it produced.

Each sprint lasts 45 seconds and ends with a retro where you pick one of three upgrades. New threats arrive one per sprint for the first six sprints. After that they just come faster.

Controls: mouse or touch. Click a card and then a slot, or drag the card. Drag a module to move it, right-click to remove it. Keys `1`-`8` pick cards, `Space` nods and confirms, `P` or `Esc` pauses, `M` mutes.

## Run locally

ES modules need HTTP, so open it through a server:

```sh
node tools/serve.mjs 8080
# http://localhost:8080
```

Tests run the game rules headless with two bots. One does nothing and has to lose early. The other plays carefully and has to get past sprint 5 on average.

```sh
node tests/sim.test.mjs
```

## Deploy

`.github/workflows/deploy.yml` runs the tests on every push and pull request. On `master` it then publishes `index.html` and `src/` to GitHub Pages.

One-time setup in the repository: Settings, Pages, Source: GitHub Actions.

## Code map

| File | What is in it |
| --- | --- |
| `src/sim.js` | Game rules. No DOM, so Node can run it. |
| `src/data.js` | Modules, perks, threat schedule, all text. |
| `src/render.js` | Scene, effects, HUD, inventory, modal cards. |
| `src/sprites.js` | People, machines, tasks, conveyor, prod rack. |
| `src/office.js` | Animated office background and lighting. |
| `src/font.js` | Bitmap font with Latin and Cyrillic glyphs. |
| `src/audio.js` | Web Audio sound effects and chiptune music. |
| `src/gfx.js` | Palette and pixel drawing helpers. |
| `src/main.js` | Boot, loop, scaling, input. |
