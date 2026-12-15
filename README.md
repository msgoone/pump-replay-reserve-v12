# LIQUIDITY LADDER — crowd gate, dense rungs, earned cap, staged clips

[![make.fun](https://make.fun/badge/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750/msgoone/pump-replay-reserve-v12/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750/leaderboard)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750/msgoone/pump-replay-reserve-v12/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750)

A deterministic paper-trading bot for the pump.fun 6h replay:
5 open slots, 12-45 SOL reserve band, 78% crowd buy share,
12 buyers, 5 seasoned wallets, 2% ladder rungs.

## How it trades

- Probes only curves with live crowd pressure: real reserve
  in band, reserve growth over a lag window, dominant buy
  tape, many distinct and seasoned buyers, few sellers, and
  one live position per creator.
- Ladders winners in many small rungs as real reserve proves
  each fresh step; the per-coin cap is earned upward by
  unrealised and banked profit, never granted up front.
- Clips profit in stages, trails the peak, stops fast on
  ratio or reserve shock, banks the completer door, and
  recycles slots into fresh probes.

No clock, no randomness, no network: every decision comes
from the replay tape alone, so two runs match byte for byte.

## Run

`node main.ts` speaks the house replay protocol on stdin and
stdout through the vendored shim in `vendor/makefun-bot.ts`.
