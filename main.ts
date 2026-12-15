// LIQUIDITY LADDER V12 entrypoint: wiring only, engine in
// strategy.ts. Exits and clips run before ladder adds, and
// fresh probes come last, all inside one deterministic pass.
import { runBot } from './vendor/makefun-bot.ts';
import { makeLadder } from './strategy.ts';

const ladder = makeLadder();

await runBot({
  onBatch(state, batch) {
    return ladder(state, batch);
  },
});
