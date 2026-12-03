/**
 * allocationView.js
 * Analyzes the synchronized 1871–2020 series across 21 allocation splits
 * from 0% U.S. / 100% International to 100% U.S. / 0% International (5% steps).
 * Displays:
 *  1. Standard 75-Year Lifecycle Stress-Test 12-Card Winner Summary:
 *     - Row 1: Best 100% Stock Splits (4 cards)
 *     - Row 2: Best Possible Vanguard TDF Glidepaths (90/10/0 -> 50/50/0 -> 30/53/17, 4 cards)
 *     - Row 3: Classic Textbook Benchmarks Tested in Cederburg's Study (4 cards)
 *  2. Full 21-Row Historical Breakdown Table with dynamic high/low pill badges
 * Exports initAllocationView() and renderAllocationView().
 */

/**
 * Pre-computed offline benchmark results across 100,000 synchronized circular 5-year block-bootstrap trials
 * of the 1871–2020 Jordà-Schularick-Taylor Macrohistory Database (Release 6).
 * Benchmark parameters:
 *  - Working Career: 40 years (ages 25–65) contributing $6,000/yr ($500/month in today's dollars)
 *  - Retirement Horizon: 35 years (ages 65–100) withdrawing 4.0%/yr (inflation-adjusted)
 *  - 100,000 synchronized circular timelines (seed 42) across all 16 countries
 */
const PRECOMPUTED_ALLOCATION_WINNERS = {
  // Row 1: Best 100% Stock Splits (4 Cards)
  stocks: {
    downside: {
      category: "1. Downside Protection (Worst 10%)",
      label: "60% U.S. / 40% Int'l",
      badgeClass: "badge-blue",
      cardClass: "card-blue",
      retireVal: "$553,281",
      endVal: "$247,660",
      caption:
        "Best protection against bad market decades & early retirement crashes.",
    },
    median: {
      category: "2. Typical / Median (50th Percentile)",
      label: "75% U.S. / 25% Int'l",
      badgeClass: "badge-purple",
      cardClass: "card-purple",
      retireVal: "$1,302,313",
      endVal: "$5,351,066",
      caption:
        "Highest middle-of-the-road compounded wealth over a full 75-year lifecycle.",
    },
    upside: {
      category: "3. Maximum Upside (Best 10%)",
      label: "100% U.S. / 0% Int'l",
      badgeClass: "badge-amber",
      cardClass: "card-amber",
      retireVal: "$3,496,753",
      endVal: "$34,228,049",
      caption:
        "Highest ceiling in lucky boom eras—but suffers the steepest drops in bad ones.",
    },
    survival: {
      category: "4. Highest Retirement Survival",
      label: "60% U.S. / 40% Int'l",
      badgeClass: "badge-green",
      cardClass: "card-green",
      survivalRate: "92.5%",
      survivalSub: "Lifetimes with money left at Age 100",
      survivalColor: "pos",
      depletionRate: "7.5%",
      depletionSub: "Ran out early (down from 14.2% for TDF)",
      depletionColor: "info",
      caption:
        "Lowest odds of running out of money over a full 35-year retirement.",
    },
  },
  // Row 2: Best Possible Vanguard Target-Date Fund Glidepaths (90/10/0 -> 50/50/0 -> 30/53/17 with 100% U.S. Bonds/Bills, 4 Cards)
  tdf: {
    downside: {
      category: "5. TDF Worst-10% Case",
      label: "70% U.S. / 30% Int'l TDF",
      badgeClass: "badge-blue",
      cardClass: "card-blue",
      retireVal: "$513,054",
      endVal: "$0",
      isDepleted: true,
      caption:
        "Best downside TDF split—yet drops to $0 before age 100 due to bond inflation drag.",
    },
    median: {
      category: "6. TDF Typical / Median Case",
      label: "100% U.S. / 0% Int'l TDF",
      badgeClass: "badge-purple",
      cardClass: "card-purple",
      retireVal: "$1,021,501",
      endVal: "$1,002,891",
      caption:
        "Peak median TDF result—leaves $1.00M at age 100 vs. $5.35M for 100% stocks.",
    },
    upside: {
      category: "7. TDF Best-10% Case",
      label: "100% U.S. / 0% Int'l TDF",
      badgeClass: "badge-amber",
      cardClass: "card-amber",
      retireVal: "$2,213,879",
      endVal: "$4,394,507",
      caption:
        "Highest ceiling TDF—capped at $4.39M vs. $34.23M for 100% U.S. stocks.",
    },
    survival: {
      category: "8. TDF Highest 35-Yr Survival",
      label: "85% U.S. / 15% Int'l TDF",
      badgeClass: "badge-green",
      cardClass: "card-green",
      survivalRate: "85.8%",
      survivalSub: "Lifetimes with money left at Age 100",
      survivalColor: "amber",
      depletionRate: "14.2%",
      depletionSub: "Ran out early (~2x failure rate of 60/40)",
      depletionColor: "neg",
      caption:
        "Best surviving TDF split—still carries a 14.2% failure rate vs. 7.5% for 100% stocks.",
    },
  },
};

/**
 * Pre-computed offline results for the four classic textbook benchmarks tested in Scott Cederburg's study.
 * Computed across the exact same 100,000 synchronized circular 5-year block trials (seed 42, 40-yr career, 35-yr retire, 4% wd).
 */
const PRECOMPUTED_CLASSIC_BENCHMARKS = {
  domestic: {
    category: "9. 100% Domestic Stocks",
    label: "100% U.S. / 0% Int'l",
    badgeClass: "badge-indigo",
    cardClass: "card-indigo",
    retireVal: "$1,290,387",
    endVal: "$4,960,649",
    endSub: "",
    survivalRate: "89.0%",
    survivalColor: "pos",
    caption:
      "Single-country concentration: slightly trails 75/25 global stocks in median wealth and drops survival odds from 92.5% to 89.0%.",
  },
  static6040: {
    category: "10. Classic Static 60/40",
    label: "U.S. 60% Stocks / 40% Bonds",
    badgeClass: "badge-coral",
    cardClass: "card-coral",
    retireVal: "$886,481",
    endVal: "$1,843,415",
    endSub: "",
    survivalRate: "90.7%",
    survivalColor: "pos",
    caption:
      "Traditional U.S. balanced portfolio: heavy bond drag cuts median Age 100 wealth by millions compared to 100% global stocks.",
  },
  bonds100: {
    category: "11. 100% Government Bonds",
    label: "100% U.S. Bonds",
    badgeClass: "badge-red",
    cardClass: "card-red",
    retireVal: "$420,158",
    endVal: "$32,795",
    endSub: "(depleted in 45%)",
    survivalRate: "55.3%",
    survivalColor: "amber",
    caption:
      "Long-horizon inflation risk: even U.S. government bonds run out of money before Age 100 in 45% of 35-year retirements.",
  },
  bills100: {
    category: "12. 100% Treasury Bills / Cash",
    label: "100% U.S. T-Bills",
    badgeClass: "badge-red",
    cardClass: "card-red",
    retireVal: "$377,251",
    endVal: "$0",
    endSub: "(depleted in 53%)",
    survivalRate: "46.8%",
    survivalColor: "neg",
    caption:
      "Highest long-term failure risk: inflation erodes cash/T-bill purchasing power, depleting the median nest egg early.",
  },
};

let synced = null;
let allocationData = [];
let hasRendered = false;

function fmtPct(v) {
  return (v * 100).toFixed(2) + "%";
}

function fmtMoney(n) {
  return "$" + Math.round(n).toLocaleString("en-US");
}

/**
 * Computes historical summary statistics (Arithmetic Mean, Volatility, Geometric Mean,
 * and 40-Year Growth of $10,000) for all 21 splits from the 1871–2020 dataset (<1 ms).
 */
function computeAllocations() {
  if (!synced || !synced.length) return;
  const N = synced.length;
  allocationData = [];

  for (let step = 0; step <= 20; step++) {
    const usPct = step * 5;
    const intlPct = 100 - usPct;
    const usW = usPct / 100;
    const intlW = intlPct / 100;

    let sum = 0;
    let logSum = 0;
    const rets = new Float64Array(N);

    for (let i = 0; i < N; i++) {
      const row = synced[i];
      const r = usW * row.usEq + intlW * row.intlEq;
      rets[i] = r;
      sum += r;
      logSum += Math.log(1 + Math.max(-0.99, r));
    }

    const arithMean = sum / N;
    const geomMean = Math.exp(logSum / N) - 1;

    let sqDiffSum = 0;
    for (let i = 0; i < N; i++) {
      const d = rets[i] - arithMean;
      sqDiffSum += d * d;
    }
    const vol = Math.sqrt(sqDiffSum / (N - 1));
    const growth40 = 10000 * Math.pow(1 + geomMean, 40);

    allocationData.push({
      step,
      usPct,
      intlPct,
      arithMean,
      vol,
      geomMean,
      growth40,
    });
  }
}

function buildSummaryCard(c) {
  let metricsHtml = "";

  if (c.survivalRate && c.depletionRate) {
    // Survival vs Depletion Card (Cards 4 & 8)
    const survCls = c.survivalColor || "pos";
    const depCls = c.depletionColor || "neg";

    metricsHtml = `
      <div class="winner-metric">
        <span class="metric-label">35-Yr Survival Rate</span>
        <strong class="metric-val ${survCls}">${c.survivalRate}</strong>
        <span class="metric-sub">${c.survivalSub}</span>
      </div>
      <div class="winner-metric">
        <span class="metric-label">Early Depletion Rate</span>
        <strong class="metric-val ${depCls}">${c.depletionRate}</strong>
        <span class="metric-sub">${c.depletionSub}</span>
      </div>`;
  } else if (c.survivalRate && c.retireVal) {
    // Classic Benchmark Card with 3 metrics (Cards 9-12)
    const survCls = c.survivalColor || "pos";
    const isDepleted = Boolean(c.endSub || c.isDepleted);

    metricsHtml = `
      <div class="winner-metric">
        <span class="metric-label">At Retirement (Age 65)</span>
        <strong class="metric-val">${c.retireVal}</strong>
      </div>
      <div class="winner-metric">
        <span class="metric-label">End of 35-Yr (Age 100)</span>
        <strong class="metric-val ${isDepleted ? "neg" : ""}">${c.endVal} ${
          c.endSub
            ? `<span class="depleted-sub">${c.endSub}</span>`
            : ""
        }</strong>
      </div>
      <div class="winner-metrics-row">
        <span class="metric-label">35-Yr Survival Rate</span>
        <strong class="metric-val ${survCls}">${c.survivalRate}</strong>
      </div>`;
  } else {
    // Standard 2-balance Card (Cards 1, 2, 3, 5, 6, 7)
    const isDepleted = Boolean(c.isDepleted || c.endVal === "$0");
    metricsHtml = `
      <div class="winner-metric">
        <span class="metric-label">At Retirement (Age 65)</span>
        <strong class="metric-val">${c.retireVal}</strong>
      </div>
      <div class="winner-metric">
        <span class="metric-label">End of 35-Yr Retire (Age 100)</span>
        <strong class="metric-val ${isDepleted ? "neg" : ""}">${c.endVal} ${
          isDepleted
            ? `<span class="depleted-sub">(depleted)</span>`
            : ""
        }</strong>
      </div>`;
  }

  const cardClass = c.cardClass || "card-blue";

  return `
    <div class="winner-card ${cardClass}">
      <div class="winner-card-top">
        <span class="winner-category">${c.category}</span>
        <span class="winner-badge ${c.badgeClass}">${c.label}</span>
      </div>
      <div class="winner-metrics">
        ${metricsHtml}
      </div>
      <p class="winner-caption">${c.caption}</p>
    </div>`;
}

/**
 * Renders the 12 Pre-Computed Winner Summary KPI Cards (Row 1: Stocks, Row 2: TDF Glidepath, Row 3: Classic Benchmarks).
 */
function renderWinnerCards() {
  const stockContainer = document.getElementById("winnerStockGrid");
  const tdfContainer = document.getElementById("winnerTdfGrid");
  const classicContainer = document.getElementById("winnerClassicGrid");

  const { stocks, tdf } = PRECOMPUTED_ALLOCATION_WINNERS;

  if (stockContainer) {
    stockContainer.innerHTML = Object.values(stocks).map(buildSummaryCard).join("");
  }

  if (tdfContainer) {
    tdfContainer.innerHTML = Object.values(tdf).map(buildSummaryCard).join("");
  }

  if (classicContainer) {
    classicContainer.innerHTML = Object.values(PRECOMPUTED_CLASSIC_BENCHMARKS)
      .map(buildSummaryCard)
      .join("");
  }
}

/**
 * Renders the 21-row table breakdown with dynamic high/low pill badges.
 */
function renderTable() {
  const tbody = document.querySelector("#allocationTable tbody");
  if (!tbody || !allocationData.length) return;

  const maxArith = Math.max(...allocationData.map((d) => d.arithMean));
  const minArith = Math.min(...allocationData.map((d) => d.arithMean));

  const maxVol = Math.max(...allocationData.map((d) => d.vol));
  const minVol = Math.min(...allocationData.map((d) => d.vol));

  const maxGeom = Math.max(...allocationData.map((d) => d.geomMean));
  const minGeom = Math.min(...allocationData.map((d) => d.geomMean));

  tbody.innerHTML = allocationData
    .map((d) => {
      const isWinner6040 = d.usPct === 60;
      const isWinner7525 = d.usPct === 75;
      const isWinner100 = d.usPct === 100;

      let rowClass = "";
      let tag = "";

      if (isWinner6040) {
        rowClass = 'class="row-winner-6040"';
        tag = ' <span class="badge-pill badge-blue badge-card-winner">Card Winner (Downside &amp; Survival)</span>';
      } else if (isWinner7525) {
        rowClass = 'class="row-winner-8020"';
        tag = ' <span class="badge-pill badge-purple badge-card-winner">Card Winner (Peak Median)</span>';
      } else if (isWinner100) {
        rowClass = 'class="row-winner-100"';
        tag = ' <span class="badge-pill badge-amber badge-card-winner">Card Winner (Peak Upside)</span>';
      }

      const extremeBadge = (val, min, max, minLabel, minClass, maxLabel, maxClass) => {
        if (Math.abs(val - max) < 1e-6) return ` <span class="badge-pill ${maxClass}">${maxLabel}</span>`;
        if (Math.abs(val - min) < 1e-6) return ` <span class="badge-pill ${minClass}">${minLabel}</span>`;
        return "";
      };

      const arithBadge = extremeBadge(d.arithMean, minArith, maxArith, "Lowest", "badge-red", "Highest", "badge-green");
      const volBadge = extremeBadge(d.vol, minVol, maxVol, "Lowest Risk", "badge-green", "Highest Risk", "badge-red");
      const geomBadge = extremeBadge(d.geomMean, minGeom, maxGeom, "Lowest Return", "badge-red", "Highest Return", "badge-green");

      return `
      <tr ${rowClass}>
        <td><strong>${d.usPct}% U.S. / ${d.intlPct}% Int'l</strong>${tag}</td>
        <td>${fmtPct(d.arithMean)}${arithBadge}</td>
        <td>${fmtPct(d.vol)}${volBadge}</td>
        <td class="pos"><strong>${fmtPct(d.geomMean)}</strong>${geomBadge}</td>
        <td class="pos"><strong>${fmtMoney(d.growth40)}</strong></td>
      </tr>`;
    })
    .join("");
}

export function renderAllocationView() {
  if (hasRendered) return;
  if (!allocationData.length) computeAllocations();
  renderWinnerCards();
  renderTable();
  hasRendered = true;
}

export function initAllocationView(syncedSeries) {
  synced = syncedSeries;
  hasRendered = false;
  computeAllocations();
  renderAllocationView();
}
