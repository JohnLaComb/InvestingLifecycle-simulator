/**
 * Builds a calendar-year synchronized series (1871–2020) pairing U.S. returns
 * with an equal-weighted International index from the exact same calendar years.
 * This ensures global crashes (1929, 1973, 2008) hit U.S. and International markets together.
 */
export function buildSyncedSeries(jstData) {
  const byYear = {};

  for (const [iso, obj] of Object.entries(jstData.countries)) {
    for (const r of obj.returns) {
      if (!byYear[r.y]) {
        byYear[r.y] = { us: null, intl: [] };
      }
      if (iso === "USA") {
        byYear[r.y].us = r;
      } else {
        byYear[r.y].intl.push(r);
      }
    }
  }

  const years = Object.keys(byYear)
    .map(Number)
    .sort((a, b) => a - b);

  const synced = [];
  for (const y of years) {
    const entry = byYear[y];
    if (entry.us && entry.intl.length > 0) {
      const intlEq =
        entry.intl.reduce((sum, r) => sum + r.eq_usd, 0) / entry.intl.length;
      const intlBd =
        entry.intl.reduce((sum, r) => sum + r.bd_usd, 0) / entry.intl.length;
      synced.push({
        y,
        usEq: entry.us.eq_usd,
        usBd: entry.us.bd_usd,
        usBill: entry.us.bl,
        intlEq,
        intlBd,
      });
    }
  }
  return synced;
}

/**
 * Helper to compute a single calendar year's blended portfolio return.
 */
function calcPortfolioReturn(row, usWeight, bondWeight) {
  const intlWeight = 1 - usWeight;
  const eqWeight = 1 - bondWeight;
  const eqRet = usWeight * row.usEq + intlWeight * row.intlEq;
  const bdRet = usWeight * row.usBd + intlWeight * row.intlBd;
  return eqWeight * eqRet + bondWeight * bdRet;
}

/**
 * Computes the exact compounded (geometric) real return of any allocation
 * over the synchronized 1871–2020 calendar-year history.
 */
export function computeSyncedGeomReturn(syncedSeries, usWeight, bondWeight) {
  let logSum = 0;
  for (const row of syncedSeries) {
    const r = calcPortfolioReturn(row, usWeight, bondWeight);
    logSum += Math.log(1 + Math.max(-0.99, r));
  }
  return Math.exp(logSum / syncedSeries.length) - 1;
}

/**
 * Calculates future value of monthly contributions over `years` at annual real return `rAnnual`.
 */
export function futureValueMonthly(annualContrib, rAnnual, years) {
  if (years <= 0) return 0;
  if (Math.abs(rAnnual) < 1e-6) return annualContrib * years;
  const rMonth = rAnnual / 12;
  const nMonths = years * 12;
  return (annualContrib / 12) * ((Math.pow(1 + rMonth, nMonths) - 1) / rMonth);
}

/**
 * Calculates the exact Vanguard Target-Date Fund asset allocation weights for a given age:
 * - 25+ years before retirement (yearsToRetire >= 25): 90% Stocks / 10% Bonds / 0% Bills
 * - 25 years down to retirement (0 <= yearsToRetire < 25): linearly glides from 90% to 50% stocks,
 *   10% to 50% bonds, 0% bills (50% Stocks / 50% Bonds at retirement)
 * - First 7 years of retirement (-7 <= yearsToRetire < 0): linearly glides to Vanguard Target Retirement Income
 *   (30% Stocks / 53% Bonds / 17% Short-Term TIPS/Bills)
 * - 7+ years into retirement (yearsToRetire < -7): holds permanently at 30% Stocks / 53% Bonds / 17% Bills
 */
function getTdfWeights(currentAge, retireAge) {
  const yearsToRetire = retireAge - currentAge;
  if (yearsToRetire >= 25) {
    return { stock: 0.90, bond: 0.10, bill: 0.00 };
  }
  if (yearsToRetire >= 0) {
    const progress = (25 - yearsToRetire) / 25;
    return {
      stock: 0.90 - 0.40 * progress,
      bond: 0.10 + 0.40 * progress,
      bill: 0.00,
    };
  }
  if (yearsToRetire >= -7) {
    const progress = -yearsToRetire / 7;
    return {
      stock: 0.50 - 0.20 * progress,
      bond: 0.50 + 0.03 * progress,
      bill: 0.17 * progress,
    };
  }
  return { stock: 0.30, bond: 0.53, bill: 0.17 };
}

/**
 * In-place Hoare/3-way quickselect finding the k-th smallest element in O(N) average time.
 */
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

/**
 * Calculates future value of monthly contributions across working years (from startAge to retireAge)
 * where each year's allocation follows the Target-Date Fund glidepath
 * (60% US / 40% Int'l stocks, 100% U.S. fixed income).
 */
export function futureValueGlidepath(annualContrib, syncedSeries, startAge, retireAge) {
  const n = syncedSeries.length;
  const eqRets = new Float64Array(n);
  const bdRets = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const row = syncedSeries[i];
    eqRets[i] = 0.6 * row.usEq + 0.4 * row.intlEq;
    bdRets[i] = row.usBd;
  }

  const calcGeom = (stockW, bondW) => {
    let logSum = 0;
    for (let i = 0; i < n; i++) {
      const r = stockW * eqRets[i] + bondW * bdRets[i];
      logSum += Math.log(1 + (r < -0.99 ? -0.99 : r));
    }
    return Math.exp(logSum / n) - 1;
  };

  let bal = 0;
  let r25Plus = null;
  for (let age = startAge; age < retireAge; age++) {
    const yearsToRetire = retireAge - age;
    let rAnnual;
    if (yearsToRetire >= 25) {
      if (r25Plus === null) r25Plus = calcGeom(0.90, 0.10);
      rAnnual = r25Plus;
    } else {
      const progress = (25 - yearsToRetire) / 25;
      rAnnual = calcGeom(0.90 - 0.40 * progress, 0.10 + 0.40 * progress);
    }

    if (Math.abs(rAnnual) < 1e-6) {
      bal += annualContrib;
    } else {
      const rMonth = rAnnual / 12;
      const growth = Math.pow(1 + rMonth, 12);
      const fvYear = (annualContrib / 12) * ((growth - 1) / rMonth);
      bal = bal * growth + fvYear;
    }
  }
  return bal;
}

/**
 * Generates and caches `numTrials` randomized block sequences of market data.
 * Uses circular block-bootstrapping (Politis & Romano) so every calendar year in the dataset
 * has an equal 1/N probability of being sampled, preserving local autocorrelation while
 * preventing end-year exclusion (e.g. 2008 in short samples or 2020 in the full series).
 * For small custom sample windows, blockSize automatically adapts: Math.max(1, Math.min(blockSize, nYearsData)).
 */
export function generateMarketSequences(
  syncedSeries,
  totalYears,
  numTrials = 10000,
  blockSize = 5
) {
  const nYearsData = syncedSeries.length;
  const effectiveBlock = Math.max(1, Math.min(blockSize, nYearsData));

  const sequences = new Array(numTrials);
  for (let trial = 0; trial < numTrials; trial++) {
    const seq = new Uint16Array(totalYears);
    let y = 0;
    while (y < totalYears) {
      // Circular bootstrap: any index 0..(nYearsData - 1) can be a block start
      const startIdx = Math.floor(Math.random() * nYearsData);
      for (let b = 0; b < effectiveBlock && y < totalYears; b++, y++) {
        seq[y] = (startIdx + b) % nYearsData;
      }
    }
    sequences[trial] = seq;
  }
  return {
    syncedSeries,
    totalYears,
    numTrials,
    blockSize: effectiveBlock,
    sequences,
  };
}

/**
 * Evaluates both Your Portfolio and the Target-Date Fund Glidepath
 * over the exact cached market timelines.
 */
export function evaluatePortfoliosFromCache(
  cachedMarket,
  {
    annualContrib,
    careerYears,
    usWeight,
    bondWeight,
    wdRate,
    useGuardrails = false,
    guardrailTrim = 10,
    guardrailMode = "bad_market",
    startAge = 25,
    retireAge,
  }
) {
  const { syncedSeries, totalYears, numTrials, sequences } = cachedMarket;
  const effectiveRetireAge = retireAge ?? startAge + careerYears;

  const customBuckets = Array.from(
    { length: totalYears + 1 },
    () => new Float64Array(numTrials)
  );
  const benchBuckets = Array.from(
    { length: totalYears + 1 },
    () => new Float64Array(numTrials)
  );

  let customRuinCount = 0;
  let benchRuinCount = 0;

  const trimRate = Math.max(0, Math.min(100, Number(guardrailTrim) || 0)) / 100.0;
  const trimFactor = 1.0 - trimRate;
  const useUnderwater = useGuardrails && trimRate > 0 && guardrailMode === "underwater";
  const useBadMarket = useGuardrails && trimRate > 0 && guardrailMode !== "underwater";

  // Pre-compute per-calendar-year returns once (<=149 rows) instead of millions of inner-loop calls
  const nRows = syncedSeries.length;
  const customRets = new Float64Array(nRows);
  const tdfEqRets = new Float64Array(nRows);
  const tdfBdRets = new Float64Array(nRows);
  const tdfBillRets = new Float64Array(nRows);
  for (let i = 0; i < nRows; i++) {
    const row = syncedSeries[i];
    customRets[i] = calcPortfolioReturn(row, usWeight, bondWeight);
    tdfEqRets[i] = 0.6 * row.usEq + 0.4 * row.intlEq;
    tdfBdRets[i] = row.usBd;
    tdfBillRets[i] = row.usBill !== undefined ? row.usBill : 0;
  }

  // Pre-compute TDF glidepath weights once per timeline year (<=85 years)
  const tdfStockW = new Float64Array(totalYears);
  const tdfBondW = new Float64Array(totalYears);
  const tdfBillW = new Float64Array(totalYears);
  for (let y = 0; y < totalYears; y++) {
    const w = getTdfWeights(startAge + y, effectiveRetireAge);
    tdfStockW[y] = w.stock;
    tdfBondW[y] = w.bond;
    tdfBillW[y] = w.bill;
  }

  for (let trial = 0; trial < numTrials; trial++) {
    const seq = sequences[trial];
    let balCustom = 0;
    let balBench = 0;
    let ruinedCustom = false;
    let ruinedBench = false;

    let wdCustomBase = 0;
    let wdBenchBase = 0;
    let nestEggCustom = 0;
    let nestEggBench = 0;

    for (let y = 0; y < totalYears; y++) {
      const rowIdx = seq[y];
      const retCustom = customRets[rowIdx];
      const retBench =
        tdfStockW[y] * tdfEqRets[rowIdx] +
        tdfBondW[y] * tdfBdRets[rowIdx] +
        tdfBillW[y] * tdfBillRets[rowIdx];

      if (y < careerYears) {
        balCustom = (balCustom + annualContrib) * (1 + retCustom);
        balBench = (balBench + annualContrib) * (1 + retBench);

        if (y === careerYears - 1) {
          nestEggCustom = balCustom;
          nestEggBench = balBench;
          wdCustomBase = balCustom * wdRate;
          wdBenchBase = balBench * wdRate;
        }
      } else {
        let shouldTrimC = false;
        let shouldTrimB = false;

        if (useUnderwater) {
          shouldTrimC = balCustom < nestEggCustom;
          shouldTrimB = balBench < nestEggBench;
        } else if (useBadMarket) {
          shouldTrimC = retCustom < 0 && balCustom <= nestEggCustom;
          shouldTrimB = retBench < 0 && balBench <= nestEggBench;
        }

        const wdC = shouldTrimC ? wdCustomBase * trimFactor : wdCustomBase;
        const wdB = shouldTrimB ? wdBenchBase * trimFactor : wdBenchBase;

        balCustom = (balCustom - wdC) * (1 + retCustom);
        if (balCustom <= 0) {
          balCustom = 0;
          ruinedCustom = true;
        }

        balBench = (balBench - wdB) * (1 + retBench);
        if (balBench <= 0) {
          balBench = 0;
          ruinedBench = true;
        }
      }

      customBuckets[y + 1][trial] = balCustom;
      benchBuckets[y + 1][trial] = balBench;
    }

    if (ruinedCustom) customRuinCount++;
    if (ruinedBench) benchRuinCount++;
  }

  const p10 = new Array(totalYears + 1);
  const p50 = new Array(totalYears + 1);
  const p90 = new Array(totalYears + 1);
  const benchP10 = new Array(totalYears + 1);
  const benchP50 = new Array(totalYears + 1);
  const benchP90 = new Array(totalYears + 1);

  const idx10 = Math.floor(numTrials * 0.1);
  const idx50 = Math.floor(numTrials * 0.5);
  const idx90 = Math.floor(numTrials * 0.9);

  // Year 0 is always $0 across all trials
  p10[0] = p50[0] = p90[0] = 0;
  benchP10[0] = benchP50[0] = benchP90[0] = 0;

  for (let yr = 1; yr <= totalYears; yr++) {
    const cArr = customBuckets[yr];
    const bArr = benchBuckets[yr];

    const c50 = quickselectRange(cArr, 0, numTrials - 1, idx50);
    p50[yr] = c50;
    p10[yr] = idx10 < idx50 ? quickselectRange(cArr, 0, idx50 - 1, idx10) : c50;
    p90[yr] = idx90 > idx50 ? quickselectRange(cArr, idx50 + 1, numTrials - 1, idx90) : c50;

    const b50 = quickselectRange(bArr, 0, numTrials - 1, idx50);
    benchP50[yr] = b50;
    benchP10[yr] = idx10 < idx50 ? quickselectRange(bArr, 0, idx50 - 1, idx10) : b50;
    benchP90[yr] = idx90 > idx50 ? quickselectRange(bArr, idx50 + 1, numTrials - 1, idx90) : b50;
  }

  return {
    numTrials,
    customSuccessRate: 100 - (customRuinCount / numTrials) * 100,
    benchSuccessRate: 100 - (benchRuinCount / numTrials) * 100,
    p10,
    p50,
    p90,
    benchP10,
    benchP50,
    benchP90,
  };
}