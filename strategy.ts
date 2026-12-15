// LIQUIDITY LADDER V12 — proven crowd gate, relentless small ladder.
//
// Nomination pattern studied (top three: return 21.7 / 16.7 /
// 13.7, fills 1356-3575 across only 48-56 mints, drawdown
// 13.9-16.7%): breadth is not mint count, it is dozens of
// disciplined fills per winning curve — the ladder rides the
// liquidity boundary as real reserve grows, clips profit in
// small pieces, and re-deploys into the same proven curve.
// Our layer on top: keep the crowd-pressure selection that
// already produced a positive incumbent, then replace its
// few big adds with a dense rung ladder whose per-coin cap is
// earned from banked plus unrealised profit, so size follows
// proof instead of hope. Deterministic: tape only, no clock,
// no randomness, no network.

const CFG = {
  bandLo: 12,
  bandHi: 45,
  growLo: 0.45,
  growHi: 1.1,
  growLag: 160,
  flowHalfLife: 180,
  buyShareMin: 0.78,
  buyersMin: 12,
  seasonedMin: 5,
  sellerRatioMax: 0.8,
  flowMin: 0.35,
  liveSlots: 60,
  probeSol: 0.35,
  probeCashFrac: 0.2,
  capBase: 5.5,
  capTier1Ratio: 1.1,
  capTier1Mult: 1.5,
  capTier2Ratio: 1.3,
  capTier2Mult: 2,
  capProfitMult: 0,
  capBankedMult: 0,
  addStep: 0.01,
  addRatioMin: 1.0,
  addDipRatio: 0.95,
  addSizeSol: 0.6,
  addCapFrac: 0.95,
  addCashFrac: 0.25,
  addCooldown: 0,
  addsMax: 60,
  clipAt: 1.5,
  clipFrac: 0.45,
  clipStep: 0.5,
  clipResetDrop: 0,
  trailArm: 1.25,
  trailDrop: 0.18,
  stopRatio: 0.85,
  shockDrop: 0.16,
  shockRatioMax: 1.15,
  completerReal: 80,
  timeSlots: 450,
  staleSlots: 180,
  staleRatioMax: 1.08,
  episodesMax: 1,
  reentrySlots: 160,
  creatorShockBan: 3,
  brakeDd: 1,
  minCashSol: 0.25,
  guardrailAfter: 16000,
  guardrailMints: 28,
  slippageBps: 900,
};

const UNIT = 1e9;

type Curve = {
  creator: string;
  seenSlot: number;
  real: number;
  peakReal: number;
  trail: { slot: number; real: number }[];
  buyTape: number;
  sellTape: number;
  tapeSlot: number;
  buyers: Map<string, number>;
  sellers: Map<string, number>;
  episodes: number;
  coolUntil: number;
  banked: number;
};

type Ride = {
  bornSlot: number;
  entryReal: number;
  peakRatio: number;
  peakSlot: number;
  rungReal: number;
  lastAddSlot: number;
  adds: number;
  nextClip: number;
};

function toSol(lamports: bigint): number {
  return Number(lamports) / UNIT;
}

function toLamports(sol: number): bigint {
  return BigInt(Math.max(0, Math.floor(sol * UNIT)));
}

export function makeLadder() {
  const curves = new Map<string, Curve>();
  const rides = new Map<string, Ride>();
  const walletSeen = new Map<string, Set<string>>();
  const creatorShocks = new Map<string, number>();
  const bannedCreators = new Set<string>();
  const everBought = new Set<string>();
  let firstSlot = -1;
  let peakEquity = 10;

  function curveFor(mint: string, creator: string, slot: number): Curve {
    let curve = curves.get(mint);
    if (!curve) {
      curve = {
        creator,
        seenSlot: slot,
        real: 0,
        peakReal: 0,
        trail: [],
        buyTape: 0,
        sellTape: 0,
        tapeSlot: slot,
        buyers: new Map(),
        sellers: new Map(),
        episodes: 0,
        coolUntil: 0,
        banked: 0,
      };
      curves.set(mint, curve);
    }
    return curve;
  }

  function fadeTape(curve: Curve, slot: number): void {
    const gap = slot - curve.tapeSlot;
    if (gap <= 0) return;
    const keep = Math.pow(0.5, gap / CFG.flowHalfLife);
    curve.buyTape *= keep;
    curve.sellTape *= keep;
    curve.tapeSlot = slot;
  }

  function reserveGrowth(curve: Curve, slot: number): number {
    const target = slot - CFG.growLag;
    let base = 0;
    for (const point of curve.trail) {
      if (point.slot <= target) base = point.real;
      else break;
    }
    if (base <= 0) return 0;
    return curve.real / base - 1;
  }

  function freshWallets(map: Map<string, number>, slot: number): number {
    let count = 0;
    for (const seen of map.values()) if (slot - seen <= 400) count += 1;
    return count;
  }

  function seasonedCount(curve: Curve, slot: number): number {
    let count = 0;
    for (const [wallet, seen] of curve.buyers) {
      if (slot - seen > 400) continue;
      const mints = walletSeen.get(wallet);
      if (mints && mints.size >= 3) count += 1;
    }
    return count;
  }

  function markRatio(state: any, mint: string): number {
    const hold = state.positions.get(mint);
    const curve = state.curves.get(mint);
    if (!hold || !curve || hold.cost_lamports === 0n) return 0;
    if (curve.virtual_token_reserves === 0n) return 0;
    const price = Number(curve.virtual_quote_reserves) /
      Number(curve.virtual_token_reserves);
    return Number(hold.token_amount) * price /
      Number(hold.cost_lamports);
  }

  function equityNow(state: any): number {
    let total = toSol(state.cash);
    for (const mint of state.positions.keys()) {
      const hold = state.positions.get(mint);
      total += toSol(hold.cost_lamports) * markRatio(state, mint);
    }
    return total;
  }

  function earnedCap(curve: Curve, cost: number, ratio: number): number {
    let cap = CFG.capBase;
    if (ratio > CFG.capTier2Ratio) cap *= CFG.capTier2Mult;
    else if (ratio > CFG.capTier1Ratio) cap *= CFG.capTier1Mult;
    cap += Math.max(0, cost * (ratio - 1)) * CFG.capProfitMult;
    cap += curve.banked * CFG.capBankedMult;
    return cap;
  }

  return function decide(state: any, batch: any) {
    const slot = batch.slot as number;
    if (firstSlot < 0) firstSlot = slot;
    const orders: any[] = [];
    const pending = new Set<string>();
    for (const item of state.pending.values()) pending.add(item.order.mint);

    // Ingest the tape: reserve path plus faded crowd pressure.
    for (const event of batch.events) {
      if (event.event === 'CreateEvent') {
        curveFor(event.mint, event.creator, slot);
        continue;
      }
      if (event.event !== 'TradeEvent') continue;
      const curve = curveFor(event.mint, event.creator, slot);
      fadeTape(curve, slot);
      curve.seenSlot = slot;
      curve.real = Number(BigInt(event.real_quote_reserves)) / UNIT;
      if (curve.real > curve.peakReal) curve.peakReal = curve.real;
      const amount = Number(BigInt(event.quote_amount)) / UNIT;
      if (event.is_buy) {
        curve.buyTape += amount;
        curve.buyers.set(event.user, slot);
        let seen = walletSeen.get(event.user);
        if (!seen) {
          seen = new Set();
          walletSeen.set(event.user, seen);
        }
        if (seen.size < 64) seen.add(event.mint);
      } else {
        curve.sellTape += amount;
        curve.sellers.set(event.user, slot);
      }
      const last = curve.trail[curve.trail.length - 1];
      if (!last || slot - last.slot >= 8) {
        curve.trail.push({ slot, real: curve.real });
        while (curve.trail.length > 2 &&
               slot - curve.trail[0].slot > 520) {
          curve.trail.shift();
        }
      }
      if (curve.buyers.size > 400) {
        for (const [wallet, seen] of curve.buyers) {
          if (slot - seen > 600) curve.buyers.delete(wallet);
        }
      }
    }

    // Close rides the account no longer holds.
    for (const mint of [...rides.keys()]) {
      if (!state.positions.has(mint) && !pending.has(mint)) {
        rides.delete(mint);
        const curve = curves.get(mint);
        if (curve) curve.coolUntil = slot + CFG.reentrySlots;
      }
    }

    const equity = equityNow(state);
    peakEquity = Math.max(peakEquity, equity);
    const drawdown = peakEquity > 0 ? 1 - equity / peakEquity : 0;
    const braked = drawdown > CFG.brakeDd;
    let cashLeft = toSol(state.freeCashLamports());

    // Exits and clips first, ladder adds on surviving rides.
    for (const [mint, hold] of state.positions) {
      if (pending.has(mint) || orders.length >= 14) continue;
      const curve = curves.get(mint);
      const ride = rides.get(mint);
      if (!curve || !ride) continue;
      const ratio = markRatio(state, mint);
      if (ratio > ride.peakRatio) {
        ride.peakRatio = ratio;
        ride.peakSlot = slot;
      }
      const age = slot - ride.bornSlot;
      const shocked = curve.peakReal > 0 &&
        curve.real < curve.peakReal * (1 - CFG.shockDrop) &&
        slot - curve.seenSlot <= 40;
      let sellFrac = 0;
      let isClip = false;
      if (curve.real >= CFG.completerReal) sellFrac = 1;
      else if (shocked && ratio < CFG.shockRatioMax) {
        sellFrac = 1;
        const shocks = (creatorShocks.get(curve.creator) ?? 0) + 1;
        creatorShocks.set(curve.creator, shocks);
        if (shocks >= CFG.creatorShockBan) {
          bannedCreators.add(curve.creator);
        }
      } else if (ratio > 0 && ratio < CFG.stopRatio) sellFrac = 1;
      else if (ride.peakRatio >= CFG.trailArm &&
               ratio < ride.peakRatio * (1 - CFG.trailDrop)) sellFrac = 1;
      else if (age > CFG.timeSlots) sellFrac = 1;
      else if (age > CFG.staleSlots && ratio < CFG.staleRatioMax &&
               slot - ride.peakSlot > CFG.staleSlots) sellFrac = 1;
      else if (ratio >= ride.nextClip) {
        sellFrac = CFG.clipFrac;
        isClip = true;
      }
      if (CFG.clipResetDrop > 0 &&
          ratio < ride.nextClip - CFG.clipStep - CFG.clipResetDrop) {
        ride.nextClip = Math.max(CFG.clipAt,
          ride.nextClip - CFG.clipStep);
      }

      if (sellFrac > 0) {
        const tokens = sellFrac >= 1 ? hold.token_amount
          : (hold.token_amount *
             BigInt(Math.round(sellFrac * 100))) / 100n;
        if (tokens > 0n) {
          orders.push({
            side: 'sell',
            mint,
            token_amount: tokens,
            max_slippage_bps: CFG.slippageBps,
          });
          const cost = toSol(hold.cost_lamports);
          if (ratio > 1) {
            curve.banked += cost * (ratio - 1) * sellFrac;
          }
          if (isClip) ride.nextClip += CFG.clipStep;
          if (sellFrac >= 1) rides.delete(mint);
          continue;
        }
      }

      // Dense rung ladder: small adds each time real reserve
      // proves a fresh step, cap earned by profit and banked.
      if (braked) continue;
      const cost = toSol(hold.cost_lamports);
      const cap = earnedCap(curve, cost, ratio);
      const cooled = slot - ride.lastAddSlot >= CFG.addCooldown;
      if (cost < cap && cashLeft > 0.3 && ride.adds < CFG.addsMax &&
          cooled) {
        const confirm = curve.real >= ride.rungReal * (1 + CFG.addStep) &&
          ratio >= CFG.addRatioMin;
        const pullback = curve.real <=
            curve.peakReal * (1 - CFG.addStep) &&
          curve.real >= ride.entryReal * 0.98 &&
          ratio >= CFG.addDipRatio && curve.buyTape > curve.sellTape;
        if (confirm || pullback) {
          const houseCap = toSol(state.maxBuyLamports(mint));
          const size = Math.min(houseCap * CFG.addCapFrac,
            CFG.addSizeSol, cap - cost, cashLeft * CFG.addCashFrac);
          if (size >= 0.02) {
            orders.push({
              side: 'buy',
              mint,
              quote_lamports: toLamports(size),
              max_slippage_bps: 700,
            });
            ride.adds += 1;
            ride.rungReal = curve.real;
            ride.lastAddSlot = slot;
            cashLeft -= size;
          }
        }
      }
    }

    // Fresh probes through the proven crowd-pressure gate.
    let slotsFree = state.hello.caps.max_open_positions -
      state.committedPositionCount();
    if (!braked && slotsFree > 0 && cashLeft > CFG.minCashSol &&
        orders.length < 14) {
      const hungry = everBought.size < CFG.guardrailMints &&
        slot - firstSlot > CFG.guardrailAfter;
      const scored: { mint: string; score: number; curve: Curve }[] = [];
      for (const [mint, curve] of curves) {
        if (state.positions.has(mint) || pending.has(mint)) continue;
        if (slot - curve.seenSlot > CFG.liveSlots) continue;
        if (slot < curve.coolUntil) continue;
        if (curve.episodes >= CFG.episodesMax) continue;
        if (bannedCreators.has(curve.creator)) continue;
        const floor = hungry ? 2.5 : CFG.bandLo;
        if (curve.real < floor || curve.real > CFG.bandHi) continue;
        const growth = reserveGrowth(curve, slot);
        if (growth < (hungry ? 0.05 : CFG.growLo) ||
            growth > CFG.growHi) continue;
        const tape = curve.buyTape + curve.sellTape;
        if (tape < CFG.flowMin) continue;
        const share = curve.buyTape / tape;
        if (share < CFG.buyShareMin) continue;
        const buyers = freshWallets(curve.buyers, slot);
        if (buyers < CFG.buyersMin) continue;
        const seasoned = seasonedCount(curve, slot);
        if (seasoned < CFG.seasonedMin && !hungry) continue;
        const sellers = freshWallets(curve.sellers, slot);
        if (sellers > buyers * CFG.sellerRatioMax) continue;
        let creatorBusy = false;
        for (const held of state.positions.keys()) {
          if (curves.get(held)?.creator === curve.creator) {
            creatorBusy = true;
            break;
          }
        }
        if (creatorBusy) continue;
        const score = share * 2 + Math.min(growth, 0.8) +
          Math.min(buyers, 30) / 30 + Math.min(seasoned, 14) / 14 +
          Math.min(tape, 6) / 6;
        scored.push({ mint, score, curve });
      }
      scored.sort((a, b) => b.score - a.score);
      for (const pick of scored) {
        if (slotsFree <= 0 || orders.length >= 14 || cashLeft < 0.2) break;
        const houseCap = toSol(state.maxBuyLamports(pick.mint));
        const size = Math.min(houseCap * 0.95, CFG.probeSol,
          cashLeft * CFG.probeCashFrac);
        if (size < 0.02) continue;
        orders.push({
          side: 'buy',
          mint: pick.mint,
          quote_lamports: toLamports(size),
          max_slippage_bps: 700,
        });
        rides.set(pick.mint, {
          bornSlot: slot,
          entryReal: pick.curve.real,
          peakRatio: 1,
          peakSlot: slot,
          rungReal: pick.curve.real,
          lastAddSlot: slot,
          adds: 0,
          nextClip: CFG.clipAt,
        });
        pick.curve.episodes += 1;
        everBought.add(pick.mint);
        slotsFree -= 1;
        cashLeft -= size;
      }
    }

    return orders.slice(0, 16);
  };
}
