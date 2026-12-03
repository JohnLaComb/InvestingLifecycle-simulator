#!/usr/bin/env node
/**
 * ============================================================================
 * Dynamic U.S. Bond Tent & Dynamic Spending Optimizer (JST Macrohistory R6)
 * ============================================================================
 * Empirically compares post-retirement U.S. 10Y Treasury Bond step-down tents
 * (10% to 30% start, -3%/yr) across three withdrawal regimes over 100,000
 * synchronized 5-year block-bootstrap lifecycles:
 *
 *   1. Rigid 4.0% Rule (constant real dollars, original baseline)
 *   2. -10% Trim While Underwater (3.6% WD whenever V_t < V_65 in real terms)
 *   3. -10% Trim After Negative Year (3.6% WD in the year after r_{t-1} < 0)
 *
 * Scope:
 *   - Career (Ages 25-64): 40 years, $6,000/yr real contributions, 100% Equities
 *   - Retirement (Ages 65-99): 35 years, 4.0% base real withdrawal of V_65
 *   - Equity Splits: 35% US / 65% Int'l through 80% US / 20% Int'l (5% steps)
 *   - Fixed Income: U.S. 10-Year Treasury Bonds (10%..30% start, -3%/yr to 0%)
 *   - Metrics Tracked: 35-Yr Survival, Worst-10% (P10), Median (P50),
 *     Avg Years Trimmed, and Lifetime Spending Delivered (%)
 *
 * Requirements:
 *   - Node.js 16+ (zero external npm dependencies)
 *   - jst_global_returns_r6.json in the same directory (or pass --data=PATH)
 *
 * Usage:
 *   node optimize_bond_tent.js
 *   node optimize_bond_tent.js --trials=100000 --workers=8 --seed=42
 * ============================================================================
 */

"use strict";

const fs = require("fs");
const path = require("path");
const os = require("os");
const { performance } = require("perf_hooks");
const { Worker, isMainThread, parentPort, workerData } = require("worker_threads");

const CONFIG = {
  minUsPct: 35,
  maxUsPct: 80,
  usStepPct: 5,
  minBondStartPct: 10,
  maxBondStartPct: 30,
  bondStepIncrementPct: 3,
  trimPct: 0.10,
  careerYears: 40,
  retireYears: 35,
  blockLen: 5,
  annualContrib: 6000.0,
  withdrawalRate: 0.04,
};

const SPENDING_REGIMES = [
  {
    key: "rigid",
    title: "Regime 1: Rigid 4.0% Rule (Original Baseline)",
    shortLabel: "Rigid 4%",
  },
  {
    key: "underwater",
    title: "Regime 2: -10% Spending Trim While Underwater (V_t < V_65)",
    shortLabel: "Trim -10% Underwater",
  },
  {
    key: "neg_year",
    title: "Regime 3: -10% Spending Trim After Negative Market Year",
    shortLabel: "Trim -10% Neg Yr",
  },
];

// ==============================================================================
// HELPERS: CLI Parser, Seeded PRNG, O(M) 3-Way Quickselect, 3D Pareto Frontier
// ==============================================================================
function parseCliArgs(argv) {
  const defaultDataPath = fs.existsSync(path.join(__dirname, "jst_global_returns_r6.json"))
    ? path.join(__dirname, "jst_global_returns_r6.json")
    : path.join(__dirname, "..", "jst_global_returns_r6.json");

  const opts = {
    trials: 100000,
    seed: 42,
    workers: Math.min(8, Math.max(1, (os.cpus().length || 2) - 1)),
    data: defaultDataPath,
    out: path.join(__dirname, "us_bond_tent_100k_dynamic_spending.json"),
  };

  for (const arg of argv.slice(2)) {
    if (!arg.startsWith("--")) continue;
    const eqIdx = arg.indexOf("=");
    if (eqIdx === -1) continue;
    const key = arg.slice(2, eqIdx);
    const val = arg.slice(eqIdx + 1);
    if (key === "trials" && Number.isFinite(Number(val)) && Number(val) > 0) {
      opts.trials = Math.floor(Number(val));
    } else if (key === "seed" && Number.isFinite(Number(val))) {
      opts.seed = Math.floor(Number(val));
    } else if (key === "workers" && Number.isFinite(Number(val)) && Number(val) >= 1) {
      opts.workers = Math.floor(Number(val));
    } else if (key === "data" && val) {
      opts.data = path.resolve(val);
    } else if (key === "out" && val) {
      opts.out = path.resolve(val);
    }
  }
  return opts;
}

function createRng(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 3-way Dutch National Flag quickselect with median-of-three pivot
function quickselectRange(arr, left, right, k) {
  while (left < right) {
    const mid = (left + right) >>> 1;
    const a = arr[left];
    const b = arr[mid];
    const c = arr[right];
    const pivot = a < b ? (b < c ? b : a < c ? c : a) : a < c ? a : b < c ? c : b;

    let lt = left;
    let i = left;
    let gt = right;
    while (i <= gt) {
      const v = arr[i];
      if (v < pivot) {
        arr[i] = arr[lt];
        arr[lt] = v;
        lt++;
        i++;
      } else if (v > pivot) {
        arr[i] = arr[gt];
        arr[gt] = v;
        gt--;
      } else {
        i++;
      }
    }
    if (k < lt) {
      right = lt - 1;
    } else if (k > gt) {
      left = gt + 1;
    } else {
      return pivot;
    }
  }
  return arr[left];
}

// Extracts exact 3D non-dominated Pareto frontier over (surv, p10, p50)
function extractParetoFrontier(candidates) {
  const sorted = [...candidates].sort((a, b) => {
    if (b.surv !== a.surv) return b.surv - a.surv;
    if (b.p10 !== a.p10) return b.p10 - a.p10;
    if (b.p50 !== a.p50) return b.p50 - a.p50;
    if (a.start_pct !== b.start_pct) return a.start_pct - b.start_pct;
    return a.duration - b.duration;
  });

  const frontier = [];
  for (const c of sorted) {
    let dominated = false;
    for (let i = 0; i < frontier.length; i++) {
      const f = frontier[i];
      if (f.p10 >= c.p10 && f.p50 >= c.p50) {
        dominated = true;
        break;
      }
    }
    if (!dominated) frontier.push(c);
  }
  return frontier;
}

// Scores Pareto-optimal strategies by closeness to Utopia (1, 1, 1) across all 3 objectives
function rankBalancedFrontier(frontier) {
  let minSurv = Infinity, maxSurv = -Infinity;
  let minP10 = Infinity, maxP10 = -Infinity;
  let minP50 = Infinity, maxP50 = -Infinity;

  for (const c of frontier) {
    if (c.surv < minSurv) minSurv = c.surv;
    if (c.surv > maxSurv) maxSurv = c.surv;
    if (c.p10 < minP10) minP10 = c.p10;
    if (c.p10 > maxP10) maxP10 = c.p10;
    if (c.p50 < minP50) minP50 = c.p50;
    if (c.p50 > maxP50) maxP50 = c.p50;
  }

  const survSpan = maxSurv - minSurv;
  const p10Span = maxP10 - minP10;
  const p50Span = maxP50 - minP50;
  const maxDist = Math.sqrt(3);

  return frontier
    .map((c) => {
      const ns = survSpan > 0 ? (c.surv - minSurv) / survSpan : 1.0;
      const np10 = p10Span > 0 ? (c.p10 - minP10) / p10Span : 1.0;
      const np50 = p50Span > 0 ? (c.p50 - minP50) / p50Span : 1.0;
      const dist = Math.hypot(1.0 - ns, 1.0 - np10, 1.0 - np50);
      return { ...c, balanced_score: (1.0 - dist / maxDist) * 100.0 };
    })
    .sort((a, b) => b.balanced_score - a.balanced_score);
}

function fmtMoney(val, width = 10) {
  return Math.round(val).toLocaleString("en-US").padStart(width, " ");
}

function fmtPct(val, width = 6) {
  return val.toFixed(2).padStart(width, " ");
}

function fmtSchedulePath(weightsPct) {
  if (!weightsPct || weightsPct.length === 0) {
    return "0% bonds (100% equities for life)";
  }
  const endAge = 65 + weightsPct.length;
  return `Age 65: ${weightsPct.map((w) => `${w}%`).join(" -> ")} -> 0% (Age ${endAge})`;
}

// ==============================================================================
// 1. DATA LOADER: Synchronized U.S. Equities, Int'l Equities & U.S. 10Y Bonds
// ==============================================================================
class JSTDataLoader {
  constructor(filepath) {
    this.filepath = filepath;
  }

  load() {
    const raw = fs.readFileSync(this.filepath, "utf8");
    const jst = JSON.parse(raw);
    const byYear = new Map();

    for (const [iso, obj] of Object.entries(jst.countries)) {
      for (const r of obj.returns) {
        const y = r.y;
        let entry = byYear.get(y);
        if (!entry) {
          entry = { us_eq: null, intl_eq: [], us_bd: null };
          byYear.set(y, entry);
        }
        if (iso === "USA") {
          entry.us_eq = typeof r.eq_usd === "number" ? r.eq_usd : r.eq;
          entry.us_bd = typeof r.bd_usd === "number" ? r.bd_usd : r.bd;
        } else if (typeof r.eq_usd === "number") {
          entry.intl_eq.push(r.eq_usd);
        }
      }
    }

    const sortedYears = Array.from(byYear.keys()).sort((a, b) => a - b);
    const validYears = [];
    const usEq = [];
    const intlEq = [];
    const usBd = [];

    for (const y of sortedYears) {
      const d = byYear.get(y);
      if (d.us_eq !== null && d.us_bd !== null && d.intl_eq.length > 0) {
        const intlAvg = d.intl_eq.reduce((acc, v) => acc + v, 0) / d.intl_eq.length;
        validYears.push(y);
        usEq.push(d.us_eq);
        intlEq.push(intlAvg);
        usBd.push(d.us_bd);
      }
    }

    return {
      years: validYears,
      us_eq: Float32Array.from(usEq),
      intl_eq: Float32Array.from(intlEq),
      us_bd: Float32Array.from(usBd),
    };
  }
}

// ==============================================================================
// 2. BOOTSTRAP ENGINE: 100,000 Paired 5-Year Block Timelines in Shared Memory
// ==============================================================================
class BootstrapEngine {
  constructor(series, { trials = 100000, blockLen = 5, totalYears = 75, seed = 42 } = {}) {
    this.trials = trials;
    this.blockLen = blockLen;
    this.totalYears = totalYears;
    this.seed = seed;
    this.sharedBuffers = this._sampleShared(series);
    this.views = BootstrapEngine.attachViews(this.sharedBuffers);
  }

  _sampleShared(s) {
    const rand = createRng(this.seed);
    const n = s.us_eq.length;
    const maxStart = n - this.blockLen + 1;
    const nBlocks = Math.floor(this.totalYears / this.blockLen) + 1;
    const totalCells = this.trials * this.totalYears;

    const buffers = {};
    const views = {};
    for (const key of ["us_eq", "intl_eq", "us_bd"]) {
      buffers[key] = new SharedArrayBuffer(totalCells * 4);
      views[key] = new Float32Array(buffers[key]);
    }

    const blockBuf = new Int32Array(nBlocks * this.blockLen);
    for (let m = 0; m < this.trials; m++) {
      for (let b = 0; b < nBlocks; b++) {
        const start = Math.floor(rand() * maxStart);
        const bOff = b * this.blockLen;
        for (let k = 0; k < this.blockLen; k++) {
          blockBuf[bOff + k] = start + k;
        }
      }
      const phaseOffset = Math.floor(rand() * this.blockLen);
      const rowBase = m * this.totalYears;
      for (let y = 0; y < this.totalYears; y++) {
        const srcIdx = blockBuf[phaseOffset + y];
        const dstIdx = rowBase + y;
        views.us_eq[dstIdx] = s.us_eq[srcIdx];
        views.intl_eq[dstIdx] = s.intl_eq[srcIdx];
        views.us_bd[dstIdx] = s.us_bd[srcIdx];
      }
    }
    return buffers;
  }

  static attachViews(buffers) {
    return {
      us_eq: new Float32Array(buffers.us_eq),
      intl_eq: new Float32Array(buffers.intl_eq),
      us_bd: new Float32Array(buffers.us_bd),
    };
  }
}

// ==============================================================================
// 3. SCHEDULE GENERATOR: 10% to 30% Starting U.S. Bonds, Decreasing -3% / Year
// ==============================================================================
class TentScheduleGenerator {
  constructor({
    minStartPct = CONFIG.minBondStartPct,
    maxStartPct = CONFIG.maxBondStartPct,
    stepIncPct = CONFIG.bondStepIncrementPct,
    maxYears = CONFIG.retireYears,
  } = {}) {
    this.minStartPct = minStartPct;
    this.maxStartPct = maxStartPct;
    this.stepIncPct = stepIncPct;
    this.maxYears = maxYears;
  }

  generate() {
    const schedules = [];

    for (let sp = this.minStartPct; sp <= this.maxStartPct; sp++) {
      const weightsPct = [];
      let cur = sp;
      while (cur > 0 && weightsPct.length < this.maxYears) {
        weightsPct.push(cur);
        cur = Math.max(0, cur - this.stepIncPct);
      }

      const duration = weightsPct.length;
      const weightsDec = Float32Array.from(weightsPct, (w) => w / 100.0);

      schedules.push({
        start_pct: sp,
        duration,
        mode: `fixed-${this.stepIncPct}%/yr`,
        label: `${sp}% (-${this.stepIncPct}%/yr, ${duration}y)`,
        weights_pct: weightsPct,
        weights_dec: weightsDec,
      });
    }

    return schedules;
  }
}

// ==============================================================================
// 4. MODULAR LIFECYCLE OPTIMIZER (Rigid + Underwater Trim + Neg-Year Trim)
// ==============================================================================
class BaseLifecycleOptimizer {
  constructor({
    contrib = CONFIG.annualContrib,
    wdRate = CONFIG.withdrawalRate,
    trimPct = CONFIG.trimPct,
    careerYears = CONFIG.careerYears,
    retireYears = CONFIG.retireYears,
  } = {}) {
    this.contrib = contrib;
    this.wdRate = wdRate;
    this.trimPct = trimPct;
    this.careerYears = careerYears;
    this.retireYears = retireYears;
    this.totalYears = careerYears + retireYears;
  }

  evaluateSplit() {
    throw new Error("evaluateSplit() must be implemented by subclass");
  }
}

class DynamicSpendingTentOptimizer extends BaseLifecycleOptimizer {
  constructor(options = {}) {
    super(options);
    this.schedules = new TentScheduleGenerator({ maxYears: this.retireYears }).generate();
  }

  _simulateCandidate(
    eqMat,
    usBd,
    v65,
    v65P10,
    v65P50,
    usPct,
    sched,
    regimeKey,
    trials,
    scratch,
    k10,
    k50
  ) {
    const M = trials;
    const Y = this.totalYears;
    const career = this.careerYears;
    const retire = this.retireYears;
    const baseWd = this.wdRate;
    const trimmedWd = baseWd * (1.0 - this.trimPct);
    const fullLifeTarget = retire * baseWd;

    const weightsDec = sched.weights_dec;
    const dur = weightsDec.length;

    let survCount = 0;
    let totalTrimmedYears = 0;
    let totalDeliveredRatioSum = 0.0;

    for (let m = 0; m < M; m++) {
      let vt = 1.0;
      const rowBase = m * Y;
      const retireBase = rowBase + career;
      let prevRet = eqMat[retireBase - 1]; // Year 39 return for Year 0 neg_year check
      let trimYrs = 0;
      let cumWd = 0.0;

      for (let t = 0; t < retire; t++) {
        let wd = baseWd;
        if (regimeKey === "underwater") {
          if (vt < 1.0) {
            wd = trimmedWd;
            trimYrs++;
          }
        } else if (regimeKey === "neg_year") {
          if (prevRet < 0.0) {
            wd = trimmedWd;
            trimYrs++;
          }
        }

        const actualWd = vt < wd ? vt : wd;
        cumWd += actualWd;

        const r =
          t < dur
            ? (1.0 - weightsDec[t]) * eqMat[retireBase + t] + weightsDec[t] * usBd[retireBase + t]
            : eqMat[retireBase + t];

        vt = (vt - wd) * (1.0 + r);
        prevRet = r;

        if (vt <= 0.0) {
          vt = 0.0;
          break;
        }
      }

      if (vt > 0.0) survCount++;
      totalTrimmedYears += trimYrs;
      totalDeliveredRatioSum += cumWd / fullLifeTarget;
      scratch[m] = vt * v65[m];
    }

    const surv = (survCount / M) * 100.0;
    const p50 = quickselectRange(scratch, 0, M - 1, k50);
    const p10 = quickselectRange(scratch, 0, k50, k10);
    const avgYearsTrimmed = totalTrimmedYears / M;
    const lifetimeSpendingPct = (totalDeliveredRatioSum / M) * 100.0;

    return {
      regime: regimeKey,
      us_pct: usPct,
      intl_pct: 100 - usPct,
      start_pct: sched.start_pct,
      duration: sched.duration,
      mode: sched.mode,
      label: sched.label,
      weights_pct: sched.weights_pct,
      surv,
      v65_p10: v65P10,
      v65_p50: v65P50,
      p10,
      p50,
      avg_years_trimmed: Number(avgYearsTrimmed.toFixed(2)),
      lifetime_spending_pct: Number(lifetimeSpendingPct.toFixed(2)),
    };
  }

  evaluateSplit(usPct, views, trials) {
    const M = trials;
    const Y = this.totalYears;
    const career = this.careerYears;
    const contrib = this.contrib;
    const wUs = usPct / 100.0;
    const wIntl = 1.0 - wUs;

    const usEq = views.us_eq;
    const intlEq = views.intl_eq;
    const usBd = views.us_bd;

    const eqMat = new Float32Array(M * Y);
    for (let i = 0; i < M * Y; i++) {
      eqMat[i] = wUs * usEq[i] + wIntl * intlEq[i];
    }

    const k10 = Math.floor(0.1 * (M - 1));
    const k50 = Math.floor(0.5 * (M - 1));
    const scratch = new Float32Array(M);

    // Precompute Age 65 starting capital V_65 once (100% equities Ages 25-64)
    const v65 = new Float32Array(M);
    for (let m = 0; m < M; m++) {
      let bal = 0.0;
      const base = m * Y;
      for (let y = 0; y < career; y++) {
        bal = (bal + contrib) * (1.0 + eqMat[base + y]);
      }
      v65[m] = bal;
    }
    scratch.set(v65);
    const v65P50 = quickselectRange(scratch, 0, M - 1, k50);
    const v65P10 = quickselectRange(scratch, 0, k50, k10);

    const zeroSched = {
      start_pct: 0,
      duration: 0,
      mode: "none",
      label: "0% (100% Stocks)",
      weights_pct: [],
      weights_dec: new Float32Array(0),
    };

    const byRegime = {};
    for (const { key: regimeKey } of SPENDING_REGIMES) {
      const baseline = this._simulateCandidate(
        eqMat,
        usBd,
        v65,
        v65P10,
        v65P50,
        usPct,
        zeroSched,
        regimeKey,
        M,
        scratch,
        k10,
        k50
      );

      const candidates = [baseline];
      for (let si = 0; si < this.schedules.length; si++) {
        candidates.push(
          this._simulateCandidate(
            eqMat,
            usBd,
            v65,
            v65P10,
            v65P50,
            usPct,
            this.schedules[si],
            regimeKey,
            M,
            scratch,
            k10,
            k50
          )
        );
      }

      const splitFrontier = extractParetoFrontier(candidates);
      const rankedSplit = rankBalancedFrontier(splitFrontier);

      const bestSurv = splitFrontier.reduce((best, c) =>
        c.surv > best.surv || (c.surv === best.surv && c.p50 > best.p50) ? c : best
      );
      const bestP10 = splitFrontier.reduce((best, c) =>
        c.p10 > best.p10 || (c.p10 === best.p10 && c.surv > best.surv) ? c : best
      );
      const bestP50 = splitFrontier.reduce((best, c) =>
        c.p50 > best.p50 || (c.p50 === best.p50 && c.surv > best.surv) ? c : best
      );

      byRegime[regimeKey] = {
        us_pct: usPct,
        intl_pct: 100 - usPct,
        configs_evaluated: candidates.length,
        baseline_100eq: baseline,
        best_surv: bestSurv,
        best_p10: bestP10,
        best_p50: bestP50,
        best_balanced: rankedSplit[0],
        all_candidates: candidates,
        pareto_frontier: splitFrontier,
      };
    }

    return {
      us_pct: usPct,
      intl_pct: 100 - usPct,
      by_regime: byRegime,
    };
  }
}

// ==============================================================================
// 5. WORKER THREAD ENTRYPOINT
// ==============================================================================
if (!isMainThread) {
  const { sharedBuffers, trials } = workerData;
  const views = BootstrapEngine.attachViews(sharedBuffers);
  const optimizer = new DynamicSpendingTentOptimizer();

  parentPort.on("message", ({ usPct }) => {
    const result = optimizer.evaluateSplit(usPct, views, trials);
    parentPort.postMessage(result);
  });
}

// ==============================================================================
// 6. MAIN RUNNER: Evaluates All 3 Regimes Across 100,000 Paired Lifecycles
// ==============================================================================
async function runAllRegimes(engine, maxWorkers) {
  const t0 = performance.now();
  const usSplits = [];
  for (let sp = CONFIG.minUsPct; sp <= CONFIG.maxUsPct; sp += CONFIG.usStepPct) {
    usSplits.push(sp);
  }

  let rawSplitResults = [];

  if (maxWorkers <= 1) {
    const opt = new DynamicSpendingTentOptimizer();
    for (let i = 0; i < usSplits.length; i++) {
      rawSplitResults.push(opt.evaluateSplit(usSplits[i], engine.views, engine.trials));
      process.stdout.write(
        `\r[100k Paired Simulation] Completed ${i + 1}/${usSplits.length} equity splits...`
      );
    }
    process.stdout.write("\n");
  } else {
    rawSplitResults = await new Promise((resolve, reject) => {
      const queue = [...usSplits];
      const results = [];
      const workers = [];
      let completed = 0;

      const workerCount = Math.min(maxWorkers, usSplits.length);
      for (let i = 0; i < workerCount; i++) {
        const w = new Worker(__filename, {
          workerData: {
            sharedBuffers: engine.sharedBuffers,
            trials: engine.trials,
          },
        });
        workers.push(w);

        w.on("message", (res) => {
          results.push(res);
          completed++;
          process.stdout.write(
            `\r[100k Paired Simulation] Completed ${completed}/${usSplits.length} equity splits...`
          );
          if (queue.length > 0) {
            w.postMessage({ usPct: queue.shift() });
          } else if (completed === usSplits.length) {
            process.stdout.write("\n");
            Promise.all(workers.map((wk) => wk.terminate())).then(() => {
              results.sort((a, b) => a.us_pct - b.us_pct);
              resolve(results);
            });
          }
        });

        w.on("error", (err) => {
          Promise.all(workers.map((wk) => wk.terminate())).finally(() => reject(err));
        });

        w.postMessage({ usPct: queue.shift() });
      }
    });
  }

  const elapsedSec = ((performance.now() - t0) / 1000).toFixed(1);
  const regimeSummaries = {};

  for (const { key: regimeKey, title: regimeTitle, shortLabel } of SPENDING_REGIMES) {
    const splitList = rawSplitResults.map((r) => r.by_regime[regimeKey]);
    const combinedFrontiers = splitList.flatMap((r) => r.pareto_frontier);
    const globalFrontier = extractParetoFrontier(combinedFrontiers);
    const globalBalancedRanked = rankBalancedFrontier(globalFrontier);

    const globalBestSurv = globalFrontier.reduce((best, c) =>
      c.surv > best.surv || (c.surv === best.surv && c.p50 > best.p50) ? c : best
    );
    const globalBestP10 = globalFrontier.reduce((best, c) =>
      c.p10 > best.p10 || (c.p10 === best.p10 && c.surv > best.surv) ? c : best
    );
    const globalBestP50 = globalFrontier.reduce((best, c) =>
      c.p50 > best.p50 || (c.p50 === best.p50 && c.surv > best.surv) ? c : best
    );
    const globalBestBalanced = globalBalancedRanked[0];

    const best100EqSurv = splitList
      .map((r) => r.baseline_100eq)
      .reduce((best, c) => (c.surv > best.surv || (c.surv === best.surv && c.p50 > best.p50) ? c : best));

    const configsPerSplit = splitList[0].configs_evaluated;
    const totalConfigs = usSplits.length * configsPerSplit;

    console.log(`\n${"=".repeat(138)}`);
    console.log(
      `${regimeTitle} | ${usSplits.length} Splits x ${configsPerSplit} schedules = ${totalConfigs} configs (${engine.trials.toLocaleString()} trials)`
    );
    console.log(`${"=".repeat(138)}`);
    console.log(
      `${"US/Intl".padEnd(8)} | ` +
        `${"100%Eq Surv".padStart(11)} ${"100%Eq P10".padStart(10)} ${"100%Eq P50".padStart(11)} ${"TrimYrs".padStart(7)} ${"LifeWD".padStart(7)} | ` +
        `${"Split Middle-Ground Tent".padEnd(22)} ${"Surv".padStart(7)} ${"P10".padStart(10)} ${"P50".padStart(11)} ${"TrimYrs".padStart(7)} ${"LifeWD".padStart(7)}`
    );
    console.log("-".repeat(138));

    for (const r of splitList) {
      const b = r.baseline_100eq;
      const m = r.best_balanced;
      const splitCol = `${String(r.us_pct).padStart(3)}/${String(r.intl_pct).padEnd(4)}`;
      console.log(
        `${splitCol} | ` +
          `${fmtPct(b.surv, 10)}% $${fmtMoney(b.p10, 9)} $${fmtMoney(b.p50, 10)} ${b.avg_years_trimmed.toFixed(1).padStart(7)} ${b.lifetime_spending_pct.toFixed(1).padStart(6)}% | ` +
          `${m.label.padEnd(22)} ${fmtPct(m.surv)}% $${fmtMoney(m.p10, 9)} $${fmtMoney(m.p50, 10)} ${m.avg_years_trimmed.toFixed(1).padStart(7)} ${m.lifetime_spending_pct.toFixed(1).padStart(6)}%`
      );
    }

    console.log(`\n--- GLOBAL WINNERS: ${shortLabel.toUpperCase()} ---`);
    const winners = [
      ["0. Best 100% Stocks (Baseline)", best100EqSurv],
      ["1. Best 35-Yr Survival", globalBestSurv],
      ["2. Best Worst-10% (P10)", globalBestP10],
      ["3. Best Median (P50)", globalBestP50],
      ["4. Best Middle Ground (All 3)", globalBestBalanced],
    ];
    for (const [tag, w] of winners) {
      const scoreNote =
        typeof w.balanced_score === "number" ? ` | Score=${w.balanced_score.toFixed(1)}/100` : "";
      console.log(
        `  ${tag.padEnd(30)}: ${String(w.us_pct).padStart(3)}% US / ${String(w.intl_pct).padStart(3)}% Intl | ` +
          `${w.label.padEnd(22)} | Surv=${fmtPct(w.surv, 5)}%, P10=$${fmtMoney(w.p10, 9)}, P50=$${fmtMoney(w.p50, 10)}, ` +
          `Trim=${w.avg_years_trimmed.toFixed(1)}y, LifeWD=${w.lifetime_spending_pct.toFixed(1)}%${scoreNote}`
      );
      console.log(`${" ".repeat(34)}Schedule: ${fmtSchedulePath(w.weights_pct)}`);
    }

    const cleanSplits = splitList.map(({ pareto_frontier, ...rest }) => rest);
    regimeSummaries[regimeKey] = {
      title: regimeTitle,
      short_label: shortLabel,
      total_configs_evaluated: totalConfigs,
      global_winners: {
        best_100eq_baseline: best100EqSurv,
        best_survival: globalBestSurv,
        best_worst10_p10: globalBestP10,
        best_median_p50: globalBestP50,
        best_middle_ground: globalBestBalanced,
      },
      top_5_middle_ground: globalBalancedRanked.slice(0, 5),
      by_equity_split: cleanSplits,
    };
  }

  // Head-to-head executive comparison across all 3 spending regimes
  console.log(`\n${"=".repeat(138)}`);
  console.log(`HEAD-TO-HEAD SUMMARY ACROSS ALL 3 SPENDING REGIMES (${engine.trials.toLocaleString()} PAIRED TRIALS | COMPLETED IN ${elapsedSec}s)`);
  console.log(`${"=".repeat(138)}`);
  console.log(
    `${"Regime & Strategy".padEnd(48)} | ${"Split".padEnd(6)} | ${"Tent".padEnd(22)} | ` +
      `${"Surv".padStart(7)} | ${"Worst 10%".padStart(10)} | ${"Median P50".padStart(11)} | ${"TrimYrs".padStart(7)} | ${"LifeWD".padStart(7)}`
  );
  console.log("-".repeat(138));

  const summaryRows = [
    ["Rigid 4% | Best 100% Stocks", regimeSummaries.rigid.global_winners.best_100eq_baseline],
    ["Rigid 4% | Best Middle-Ground Tent", regimeSummaries.rigid.global_winners.best_middle_ground],
    ["Rigid 4% | Best Survival Tent", regimeSummaries.rigid.global_winners.best_survival],
    ["-10% Underwater | Best 100% Stocks", regimeSummaries.underwater.global_winners.best_100eq_baseline],
    ["-10% Underwater | Best Middle-Ground Tent", regimeSummaries.underwater.global_winners.best_middle_ground],
    ["-10% Underwater | Best Survival Tent", regimeSummaries.underwater.global_winners.best_survival],
    ["-10% Neg Year | Best 100% Stocks", regimeSummaries.neg_year.global_winners.best_100eq_baseline],
    ["-10% Neg Year | Best Middle-Ground Tent", regimeSummaries.neg_year.global_winners.best_middle_ground],
    ["-10% Neg Year | Best Survival Tent", regimeSummaries.neg_year.global_winners.best_survival],
  ];

  for (const [label, c] of summaryRows) {
    const sp = `${c.us_pct}/${c.intl_pct}`;
    console.log(
      `${label.padEnd(48)} | ${sp.padEnd(6)} | ${c.label.padEnd(22)} | ` +
        `${fmtPct(c.surv)}% | $${fmtMoney(c.p10, 9)} | $${fmtMoney(c.p50, 10)} | ` +
        `${c.avg_years_trimmed.toFixed(1).padStart(7)} | ${c.lifetime_spending_pct.toFixed(1).padStart(6)}%`
    );
  }

  return {
    elapsed_seconds: Number(elapsedSec),
    regimes: regimeSummaries,
  };
}

async function main() {
  const opts = parseCliArgs(process.argv);

  const loader = new JSTDataLoader(opts.data);
  const series = loader.load();

  console.log(
    `Loaded ${series.years.length} synchronized historical years (${series.years[0]}-${series.years[series.years.length - 1]}).`
  );
  console.log(
    `Sampling ${opts.trials.toLocaleString()} paired 5-year block-bootstrap lifecycles (seed=${opts.seed}) across ${opts.workers} workers...`
  );

  const engine = new BootstrapEngine(series, {
    trials: opts.trials,
    blockLen: CONFIG.blockLen,
    totalYears: CONFIG.careerYears + CONFIG.retireYears,
    seed: opts.seed,
  });

  const results = await runAllRegimes(engine, opts.workers);

  const payload = {
    metadata: {
      generated_at: new Date().toISOString(),
      dataset_years: `${series.years[0]}-${series.years[series.years.length - 1]}`,
      historical_year_count: series.years.length,
      trials: opts.trials,
      seed: opts.seed,
      block_length_years: CONFIG.blockLen,
      fixed_income_asset: "U.S. 10-Year Treasury Bonds",
      equity_split_range_us_pct: `${CONFIG.minUsPct}%-${CONFIG.maxUsPct}% (step ${CONFIG.usStepPct}%)`,
      bond_start_range_pct: `${CONFIG.minBondStartPct}%-${CONFIG.maxBondStartPct}%`,
      bond_decrease_increment_pct: CONFIG.bondStepIncrementPct,
      spending_trim_pct: CONFIG.trimPct * 100,
      career_years: CONFIG.careerYears,
      retire_years: CONFIG.retireYears,
      annual_real_contribution_usd: CONFIG.annualContrib,
      initial_withdrawal_rate: CONFIG.withdrawalRate,
    },
    ...results,
  };

  fs.writeFileSync(opts.out, JSON.stringify(payload, null, 2), "utf8");
  console.log(`\nSaved full 100k-trial dynamic spending results to ${opts.out}`);
}

if (isMainThread) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}