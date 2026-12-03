/**
 * bondTentOptimizer.js
 * Browser-friendly client implementation of the Dynamic Equity Tent Optimizer.
 * Runs directly inside the web browser via Web Worker or async chunks,
 * logging full results directly to the browser DevTools console (F12 -> Console)
 * or accessible via window.runBondTentOptimization().
 */

function createRng(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function quickselectRange(arr, left, right, k) {
  while (left < right) {
    const mid = (left + right) >>> 1;
    const pivot = arr[mid];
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

function fmtMoney(val, width = 10) {
  const s = Math.round(val).toLocaleString("en-US");
  return s.padStart(width, " ");
}

function fmtPct(val, width = 6) {
  return val.toFixed(2).padStart(width, " ");
}

export class BrowserBondTentOptimizer {
  constructor(jstData, { trials = 10000, seed = 42, includePreRetireRamp = false, contrib = 6000.0, wdRate = 0.04 } = {}) {
    this.jstData = jstData;
    this.trials = trials;
    this.seed = seed;
    this.includePreRetireRamp = includePreRetireRamp;
    this.careerYears = 40;
    this.retireYears = 35;
    this.totalYears = 75;
    this.contrib = contrib;
    this.wdRate = wdRate;
    this.rawSeries = this._extractSeries();
    this.mats = this._buildMatrices();

    this.tStarts = includePreRetireRamp ? [0, -1, -2, -3, -4, -5] : [0];
    this.bPeaks = [0.0];
    for (let k = 1; k <= 16; k++) this.bPeaks.push((k * 3) / 100);
    this.bPeaks.push(0.5);
    this.tDecays = Array.from({ length: 20 }, (_, i) => i + 1);
    this.alphas = [0.5, 1.0, 2.0];
  }

  _extractSeries() {
    const byYear = new Map();
    for (const [iso, obj] of Object.entries(this.jstData.countries)) {
      for (const r of obj.returns) {
        const y = r.y;
        let entry = byYear.get(y);
        if (!entry) {
          entry = { us_eq: null, intl_eq: [], us_bd: null, intl_bd: [], us_bill: null };
          byYear.set(y, entry);
        }
        if (iso === "USA") {
          entry.us_eq = typeof r.eq_usd === "number" ? r.eq_usd : r.eq;
          entry.us_bd = typeof r.bd_usd === "number" ? r.bd_usd : r.bd;
          entry.us_bill =
            typeof r.bl === "number"
              ? r.bl
              : typeof r.bill === "number"
              ? r.bill
              : entry.us_bd;
        } else {
          if (typeof r.eq_usd === "number") entry.intl_eq.push(r.eq_usd);
          if (typeof r.bd_usd === "number") entry.intl_bd.push(r.bd_usd);
        }
      }
    }

    const years = Array.from(byYear.keys()).sort((a, b) => a - b);
    const series = { us_eq: [], intl_eq: [], us_bd: [], intl_bd: [], us_bill: [] };

    for (const y of years) {
      const d = byYear.get(y);
      if (d.us_eq !== null && d.intl_eq.length > 0 && d.intl_bd.length > 0) {
        series.us_eq.push(d.us_eq);
        series.intl_eq.push(d.intl_eq.reduce((a, b) => a + b, 0) / d.intl_eq.length);
        series.us_bd.push(d.us_bd);
        series.intl_bd.push(d.intl_bd.reduce((a, b) => a + b, 0) / d.intl_bd.length);
        series.us_bill.push(d.us_bill);
      }
    }

    return {
      us_eq: Float32Array.from(series.us_eq),
      intl_eq: Float32Array.from(series.intl_eq),
      us_bd: Float32Array.from(series.us_bd),
      intl_bd: Float32Array.from(series.intl_bd),
      us_bill: Float32Array.from(series.us_bill),
    };
  }

  _buildMatrices() {
    const s = this.rawSeries;
    const rand = createRng(this.seed);
    const n = s.us_eq.length;
    const blockLen = 5;
    const maxStart = n - blockLen + 1;
    const nBlocks = Math.floor(this.totalYears / blockLen) + 1;
    const totalCells = this.trials * this.totalYears;

    const views = {
      us_eq: new Float32Array(totalCells),
      intl_eq: new Float32Array(totalCells),
      us_bd: new Float32Array(totalCells),
      intl_bd: new Float32Array(totalCells),
      us_bill: new Float32Array(totalCells),
    };

    const blockBuf = new Int32Array(nBlocks * blockLen);
    for (let m = 0; m < this.trials; m++) {
      for (let b = 0; b < nBlocks; b++) {
        const start = Math.floor(rand() * maxStart);
        const bOff = b * blockLen;
        for (let k = 0; k < blockLen; k++) {
          blockBuf[bOff + k] = start + k;
        }
      }
      const phaseOffset = Math.floor(rand() * blockLen);
      const rowBase = m * this.totalYears;
      for (let y = 0; y < this.totalYears; y++) {
        const srcIdx = blockBuf[phaseOffset + y];
        const dstIdx = rowBase + y;
        views.us_eq[dstIdx] = s.us_eq[srcIdx];
        views.intl_eq[dstIdx] = s.intl_eq[srcIdx];
        views.us_bd[dstIdx] = s.us_bd[srcIdx];
        views.intl_bd[dstIdx] = s.intl_bd[srcIdx];
        views.us_bill[dstIdx] = s.us_bill[srcIdx];
      }
    }
    return views;
  }

  evaluateSplit(usPct, fixedMode = "us_bd") {
    const M = this.trials;
    const Y = this.totalYears;
    const career = this.careerYears;
    const retire = this.retireYears;
    const contrib = this.contrib;
    const wdRate = this.wdRate;
    const wUs = usPct / 100.0;
    const wIntl = 1.0 - wUs;

    const views = this.mats;
    const usEq = views.us_eq;
    const intlEq = views.intl_eq;
    const eqMat = new Float32Array(M * Y);
    for (let i = 0; i < M * Y; i++) {
      eqMat[i] = wUs * usEq[i] + wIntl * intlEq[i];
    }

    let fixedMat;
    if (fixedMode === "us_bd") {
      fixedMat = views.us_bd;
    } else if (fixedMode === "us_bill") {
      fixedMat = views.us_bill;
    } else if (fixedMode === "intl_bd") {
      fixedMat = views.intl_bd;
    } else if (fixedMode === "matched_gl_bd") {
      fixedMat = new Float32Array(M * Y);
      const usBd = views.us_bd;
      const intlBd = views.intl_bd;
      for (let i = 0; i < M * Y; i++) {
        fixedMat[i] = wUs * usBd[i] + wIntl * intlBd[i];
      }
    } else {
      fixedMat = views.us_bd;
    }

    const k10 = Math.floor(0.1 * (M - 1));
    const k50 = Math.floor(0.5 * (M - 1));
    const scratch = new Float32Array(M);

    const v60 = new Float32Array(M);
    const careerPre = career - 5;
    for (let m = 0; m < M; m++) {
      let bal = 0.0;
      const base = m * Y;
      for (let y = 0; y < careerPre; y++) {
        bal = (bal + contrib) * (1.0 + eqMat[base + y]);
      }
      v60[m] = bal;
    }

    const v65Cache = new Map();
    const v65P50Cache = new Map();
    const keyOf = (ts, bp) => `${ts}_${bp}`;

    for (const ts of this.tStarts) {
      for (const bp of this.bPeaks) {
        if (bp === 0.0 && ts !== 0) {
          v65Cache.set(keyOf(ts, bp), v65Cache.get(keyOf(0, 0.0)));
          v65P50Cache.set(keyOf(ts, bp), v65P50Cache.get(keyOf(0, 0.0)));
          continue;
        }
        const v65 = new Float32Array(M);
        const wbPre = new Float32Array(5);
        for (let i = 0; i < 5; i++) {
          const t = i - 5;
          wbPre[i] = ts < 0 && t >= ts && bp > 0.0 ? (bp * (t - ts + 1)) / (1 - ts) : 0.0;
        }

        for (let m = 0; m < M; m++) {
          let bal = v60[m];
          const base = m * Y + careerPre;
          for (let i = 0; i < 5; i++) {
            const wb = wbPre[i];
            const eqR = eqMat[base + i];
            const r = wb > 0.0 ? (1.0 - wb) * eqR + wb * fixedMat[base + i] : eqR;
            bal = (bal + contrib) * (1.0 + r);
          }
          v65[m] = bal;
        }

        scratch.set(v65);
        const p50_65 = quickselectRange(scratch, 0, M - 1, k50);
        v65Cache.set(keyOf(ts, bp), v65);
        v65P50Cache.set(keyOf(ts, bp), p50_65);
      }
    }

    const baseV65 = v65Cache.get(keyOf(0, 0.0));
    let baseSurvCount = 0;
    for (let m = 0; m < M; m++) {
      let vt = 1.0;
      const base = m * Y + career;
      for (let t = 0; t < retire; t++) {
        vt = (vt - wdRate) * (1.0 + eqMat[base + t]);
        if (vt <= 0.0) {
          vt = 0.0;
          break;
        }
      }
      if (vt > 0.0) baseSurvCount++;
      scratch[m] = vt * baseV65[m];
    }

    const baseP50 = quickselectRange(scratch, 0, M - 1, k50);
    const baseP10 = quickselectRange(scratch, 0, k50, k10);
    const baseSurv = (baseSurvCount / M) * 100.0;

    const baseline = {
      us_pct: usPct,
      intl_pct: 100 - usPct,
      t_start: 0,
      B_peak: 0.0,
      t_decay: 0,
      alpha: 1.0,
      surv: baseSurv,
      v65_p50: v65P50Cache.get(keyOf(0, 0.0)),
      p10: baseP10,
      p50: baseP50,
      penalty_vs_own_eq: 0.0,
    };

    let bestSurv = baseline;
    let bestP10 = baseline;
    let bestPareto10 = baseline;
    let bestPareto5 = baseline;

    const vtArr = new Float32Array(M);
    const wbCurve = new Float32Array(retire);

    for (let bi = 1; bi < this.bPeaks.length; bi++) {
      const bp = this.bPeaks[bi];
      for (const td of this.tDecays) {
        for (const al of this.alphas) {
          for (let t = 0; t < td; t++) {
            wbCurve[t] = bp * Math.pow(1.0 - t / td, al);
          }

          let survCount = 0;
          for (let m = 0; m < M; m++) {
            let vt = 1.0;
            const base = m * Y + career;
            for (let t = 0; t < td; t++) {
              const wb = wbCurve[t];
              const r = (1.0 - wb) * eqMat[base + t] + wb * fixedMat[base + t];
              vt = (vt - wdRate) * (1.0 + r);
              if (vt <= 0.0) {
                vt = 0.0;
                break;
              }
            }
            if (vt > 0.0) {
              for (let t = td; t < retire; t++) {
                vt = (vt - wdRate) * (1.0 + eqMat[base + t]);
                if (vt <= 0.0) {
                  vt = 0.0;
                  break;
                }
              }
            }
            if (vt > 0.0) survCount++;
            vtArr[m] = vt;
          }

          const sVal = (survCount / M) * 100.0;

          for (const ts of this.tStarts) {
            const v65 = v65Cache.get(keyOf(ts, bp));
            for (let m = 0; m < M; m++) {
              scratch[m] = vtArr[m] * v65[m];
            }
            const p50Val = quickselectRange(scratch, 0, M - 1, k50);
            const p10Val = quickselectRange(scratch, 0, k50, k10);
            const penVal = ((baseP50 - p50Val) / baseP50) * 100.0;

            const cand = {
              us_pct: usPct,
              intl_pct: 100 - usPct,
              t_start: ts,
              B_peak: bp,
              t_decay: td,
              alpha: al,
              surv: sVal,
              v65_p50: v65P50Cache.get(keyOf(ts, bp)),
              p10: p10Val,
              p50: p50Val,
              penalty_vs_own_eq: penVal,
            };

            if (sVal > bestSurv.surv || (sVal === bestSurv.surv && p50Val > bestSurv.p50)) {
              bestSurv = cand;
            }
            if (p10Val > bestP10.p10) {
              bestP10 = cand;
            }
            if (
              penVal <= 10.0 &&
              (sVal > bestPareto10.surv || (sVal === bestPareto10.surv && p10Val > bestPareto10.p10))
            ) {
              bestPareto10 = cand;
            }
            if (
              penVal <= 5.0 &&
              (sVal > bestPareto5.surv || (sVal === bestPareto5.surv && p10Val > bestPareto5.p10))
            ) {
              bestPareto5 = cand;
            }
          }
        }
      }
    }

    return {
      us_pct: usPct,
      intl_pct: 100 - usPct,
      baseline_100eq: baseline,
      best_surv: bestSurv,
      best_p10: bestP10,
      best_pareto_10: bestPareto10,
      best_pareto_5: bestPareto5,
    };
  }

  async runFullSweep(fixedMode = "us_bd", label = "U.S. 10Y Treasury Bonds", onProgress = null) {
    const t0 = performance.now();
    const usSplits = Array.from({ length: 21 }, (_, i) => i * 5);
    const splitResults = [];

    console.log(`Starting 21-Split Sweep: ${label} (${this.trials.toLocaleString()} trials)...`);
    for (let i = 0; i < usSplits.length; i++) {
      const usPct = usSplits[i];
      splitResults.push(this.evaluateSplit(usPct, fixedMode));
      if (typeof onProgress === "function") {
        onProgress(i + 1, usSplits.length, usPct);
      }
      // Yield to event loop so browser stays responsive
      await new Promise((r) => setTimeout(r, 0));
    }

    let globalBestEqP50 = -Infinity;
    let globalBestEqSurv = splitResults[0].baseline_100eq;
    let globalBestEqP10 = splitResults[0].baseline_100eq;

    for (const r of splitResults) {
      const b = r.baseline_100eq;
      if (b.p50 > globalBestEqP50) globalBestEqP50 = b.p50;
      if (b.surv > globalBestEqSurv.surv) globalBestEqSurv = b;
      if (b.p10 > globalBestEqP10.p10) globalBestEqP10 = b;
    }

    for (const r of splitResults) {
      for (const k of ["baseline_100eq", "best_surv", "best_p10", "best_pareto_10", "best_pareto_5"]) {
        r[k].penalty_vs_global_best_eq = ((globalBestEqP50 - r[k].p50) / globalBestEqP50) * 100.0;
      }
    }

    const pickBest = (arr, cmp) => arr.reduce((best, cur) => (cmp(cur, best) > 0 ? cur : best));
    const globalMaxSurv = pickBest(
      splitResults.map((r) => r.best_surv),
      (a, b) => (a.surv !== b.surv ? a.surv - b.surv : a.p50 - b.p50)
    );
    const globalMaxP10 = pickBest(
      splitResults.map((r) => r.best_p10),
      (a, b) => a.p10 - b.p10
    );
    const globalPareto10 = pickBest(
      splitResults.map((r) => r.best_pareto_10),
      (a, b) => (a.surv !== b.surv ? a.surv - b.surv : a.p10 - b.p10)
    );

    const elapsed = ((performance.now() - t0) / 1000).toFixed(1);
    const configsPerSplit = this.includePreRetireRamp ? 6121 : 1021;

    console.log(`\n${"=".repeat(98)}`);
    console.log(
      `[${label}] 21 Splits x ${configsPerSplit.toLocaleString()} tents = ` +
        `${(21 * configsPerSplit).toLocaleString()} configs (${this.trials.toLocaleString()} trials) in ${elapsed}s`
    );
    console.log(`${"=".repeat(98)}`);

    // Interactive sortable table in browser DevTools
    if (typeof console.table === "function") {
      console.table(
        splitResults.map((r) => {
          const b = r.baseline_100eq;
          const p = r.best_pareto_10;
          return {
            "Equity Split": `${r.us_pct}% US / ${r.intl_pct}% Intl`,
            "100% Eq Surv": `${b.surv.toFixed(1)}%`,
            "100% Eq P50": `$${Math.round(b.p50).toLocaleString()}`,
            "Pareto Tent (Peak/Yrs/Shape)": `${Math.round(p.B_peak * 100)}% Bonds / ${p.t_decay}y / α=${p.alpha.toFixed(1)}`,
            "Tent Surv": `${p.surv.toFixed(1)}%`,
            "Tent P10": `$${Math.round(p.p10).toLocaleString()}`,
            "Tent P50": `$${Math.round(p.p50).toLocaleString()}`,
            "P50 Drag": `${p.penalty_vs_own_eq.toFixed(1)}%`,
          };
        })
      );
    }

    console.log(
      `${"US/Intl".padEnd(8)} | ${"100% Eq Surv".padStart(12)} ${"100% Eq P50".padStart(12)} | ` +
        `${"Pareto <=10% Tent (Bp/D/a)".padEnd(26)} ${"Surv".padStart(7)} ${"P10".padStart(10)} ${"P50".padStart(12)}`
    );
    console.log("-".repeat(98));

    for (const r of splitResults) {
      const b = r.baseline_100eq;
      const p = r.best_pareto_10;
      const splitCol = `${String(r.us_pct).padStart(3)}/${String(r.intl_pct).padEnd(4)}`;
      const tentStr = `${String(Math.round(p.B_peak * 100)).padStart(2)}% / ${String(p.t_decay).padStart(2)}y / a=${p.alpha.toFixed(1)}`;
      console.log(
        `${splitCol} | ${fmtPct(b.surv, 11)}% $${fmtMoney(b.p50)} | ` +
          `${tentStr.padEnd(26)} ${fmtPct(p.surv)}% $${fmtMoney(p.p10, 9)} $${fmtMoney(p.p50)}`
      );
    }

    console.log("\n--- GLOBAL WINNERS ACROSS ALL 21 EQUITY SPLITS ---");
    const winners = [
      ["Best 100% Eq (Survival)", globalBestEqSurv],
      ["Best 100% Eq (Worst-10%)", globalBestEqP10],
      ["Global Pareto (<=10% Pen)", globalPareto10],
      ["Global Max Worst-10% P10", globalMaxP10],
      ["Global Max Survival", globalMaxSurv],
    ];
    for (const [tag, w] of winners) {
      console.log(
        `  ${tag.padEnd(26)}: ${String(w.us_pct).padStart(3)}% US / ${String(w.intl_pct).padStart(3)}% Intl | ` +
          `ts=${String(w.t_start).padStart(2)}, Bp=${String(Math.round(w.B_peak * 100)).padStart(2)}%, ` +
          `D=${String(w.t_decay).padStart(2)}y, a=${w.alpha.toFixed(1)} | ` +
          `Surv=${fmtPct(w.surv, 5)}%, P10=$${fmtMoney(w.p10, 9)}, P50=$${fmtMoney(w.p50)}`
      );
    }

    return {
      fixed_mode: fixedMode,
      label,
      global_winners: {
        best_100eq_surv: globalBestEqSurv,
        best_100eq_p10: globalBestEqP10,
        pareto_10pct: globalPareto10,
        max_p10: globalMaxP10,
        max_surv: globalMaxSurv,
      },
      by_equity_split: splitResults,
    };
  }
}
