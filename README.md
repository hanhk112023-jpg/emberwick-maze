# Emberwick — The Cartographer's Maze

[![make.fun · best-maze-game-20261212-1200](https://make.fun/badge/best-maze-game-20261212-1200.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![rank](https://make.fun/badge/best-maze-game-20261212-1200/hanhk112023-jpg/emberwick-maze/rank.svg)](https://make.fun/bounty/best-maze-game-20261212-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![reward](https://make.fun/badge/best-maze-game-20261212-1200/hanhk112023-jpg/emberwick-maze/reward.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)

Five depths of uncharted dark, one lantern, and a map that only exists where
you have walked. Emberwick is a complete maze game that plays offline in a
desktop browser from its own static files — no build step, no network, no
library, every pixel and sound drawn and synthesised by its own code.

## The game

- **A maze you can see** — procedurally generated labyrinths (recursive
  backtracker with knocked-out loops to escape through), rendered as raised
  stone with a lit top edge, speckled floors and a warm lantern glow.
- **A way out worth finding** — the gate is marked on your parchment map from
  the first step, pulsing red, and glows in the world when you near it.
- **A map that fills as you go** — the cartographer's panel charts every
  corridor your lantern has touched, with explored shards, your position, the
  gate, and a live "charted %" for the depth. Unexplored stone stays black;
  explored stone stays dim behind you.
- **Timed and counted** — every depth runs a clock and a step counter, with a
  full expedition ledger (time, steps, shards, hearts) and a persistent best
  score.
- **Wisps that hunt by scent** — pale spirits pathfind toward you through the
  maze when you come close, bite a heart off, and multiply and quicken as you
  descend through five named depths, each with its own palette.
- **Ember shards** hidden in dead ends: gather five to kindle a new heart.
- **Dash** on Shift with a stamina bar and an ember trail; **click any
  corridor** to chart a dashed path and walk it; pause, mute, restart.
- **Sound** synthesised with WebAudio — footsteps, shard chimes, wisp warnings,
  the gate's chord. Nothing is loaded from anywhere.

## Play

```sh
python3 -m http.server -d game 8080
# open http://localhost:8080
```

WASD / arrows walk, Shift dashes, click charts a path, P pauses, M mutes,
R starts a new maze, Enter descends.

## Hand in

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` (Node 22) copies `game/` and `screenshots/` to the output directory
and writes `dossier.json` with the vendored `vendor/makefun-game.ts`, copied
from the kit unchanged. Screenshots are real renders of the game in a browser,
staged deterministically with `?shot=title|play|deep|victory&seed=7`.

Written for [make.fun](https://make.fun)'s "Make the best maze game" bounty.
