import { calculateAnnualSS } from "./socialSecurity.js";
import {
  buildSyncedSeries,
  computeSyncedGeomReturn,
  futureValueMonthly,
  futureValueGlidepath,
  generateMarketSequences,
  evaluatePortfoliosFromCache,
} from "./bootstrapEngine.js";
import { initCountriesView, renderCountriesView } from "./countriesView.js";
import { initAllocationView, renderAllocationView } from "./allocationView.js";
import { BrowserBondTentOptimizer } from "./bondTentOptimizer.js";

let allSyncedSeries = null;
let activeSyncedSeries = null;
let cachedMarketSequences = null;
let lastBootstrap = null;
let lastStartAge = 25;
let lastCareerYears = 42;
let lastRows = null;
let lastWorkingIncome = 60000;
let currentStartYear = 1871;
let currentEndYear = 2020;

const fmtMoney = (n) => "$" + Math.round(n).toLocaleString("en-US");

const fmtCompact = (n) => {
  if (n <= 0) return "$0";
  if (n >= 1e6) return "$" + (n / 1e6).toFixed(1) + "M";
  if (n >= 1e3) return "$" + (n / 1e3).toFixed(1) + "k";
  return "$" + Math.round(n);
};

async function init() {
  try {
    const res = await fetch("jst_global_returns_r6.json");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const jstData = await res.json();
    allSyncedSeries = buildSyncedSeries(jstData);
    activeSyncedSeries = allSyncedSeries;

    const statusEl = document.getElementById("dataStatus");
    statusEl.textContent = `Loaded ${jstData.meta.countryCount} Countries (${activeSyncedSeries.length} Synced Yrs)`;

    bindTabs();
    bindControls();
    initCountriesView(jstData);
    initAllocationView(allSyncedSeries);
    setupOptimizerGlobals(jstData);
    updateAll("regenerate");
  } catch (err) {
    document.getElementById("dataStatus").textContent =
      "Error loading historical data. Please refresh.";
    console.error(err);
  }
}

function setupOptimizerGlobals(jstData) {
  window.runBondTentOptimization = async function (options = {}) {
    const trials = options.trials || 10000;
    const fixedMode = options.fixedMode || "us_bd";
    const includePreRetireRamp = Boolean(options.includePreRetireRamp);
    const labelMap = {
      us_bd: "U.S. 10Y Treasury Bonds",
      matched_gl_bd: "Matched-Weight Global Sovereign Bonds",
      intl_bd: "Pure International Sovereign Bonds",
      us_bill: "U.S. Short-Term Treasury Bills",
    };
    const label = labelMap[fixedMode] || fixedMode;

    console.log(
      `%c[Dynamic Bond-Tent Optimizer] Initializing 21-Split Simulation...`,
      "color: #3b82f6; font-weight: bold; font-size: 13px;"
    );
    console.log(
      `%cConfiguration: ${trials.toLocaleString()} trials | Fixed Income: ${label} | Pre-Retire Ramp: ${includePreRetireRamp}`,
      "color: #94a3b8;"
    );

    const opt = new BrowserBondTentOptimizer(jstData, {
      trials,
      seed: options.seed || 42,
      includePreRetireRamp,
      contrib: options.contrib || 6000,
      wdRate: options.wdRate || 0.04,
    });

    return await opt.runFullSweep(fixedMode, label, options.onProgress);
  };

  console.log(
    "%c💡 Scott Cederburg Dynamic Bond-Tent Optimizer is ready in your browser!",
    "color: #10b981; font-weight: bold; font-size: 13px;"
  );
  console.log(
    "%cRun runBondTentOptimization() in this console to evaluate all 21 equity splits and optimal bond-tent configurations.\nOptions: runBondTentOptimization({ trials: 10000, fixedMode: 'us_bd', includePreRetireRamp: false })\nModes: 'us_bd', 'matched_gl_bd', 'intl_bd', 'us_bill'",
    "color: #94a3b8;"
  );
}

function bindTabs() {
  const tabScrollPositions = {
    simulatorView: 0,
  };

  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetId = btn.dataset.tab;
      const currentActiveBtn = document.querySelector(".tab-btn.active");
      const currentTabId = currentActiveBtn ? currentActiveBtn.dataset.tab : null;

      if (currentTabId === targetId) {
        return; // Already on this tab
      }

      // 1. Save scroll position of the tab we are leaving
      if (currentTabId) {
        tabScrollPositions[currentTabId] =
          window.scrollY || document.documentElement.scrollTop || 0;
      }

      // 2. Switch tab UI
      document
        .querySelectorAll(".tab-btn")
        .forEach((b) => b.classList.toggle("active", b === btn));
      if (typeof btn.scrollIntoView === "function") {
        btn.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
      }
      document
        .querySelectorAll(".view-section")
        .forEach((sec) => sec.classList.toggle("hidden", sec.id !== targetId));

      // 3. Render tab-specific content if needed
      if (targetId === "countriesView") {
        renderCountriesView();
      } else if (targetId === "allocationView") {
        renderAllocationView();
      }

      // 4. Restore saved scroll position or start at top (0) for newly visited tabs
      const targetScroll =
        tabScrollPositions[targetId] !== undefined ? tabScrollPositions[targetId] : 0;
      window.scrollTo(0, targetScroll);
      requestAnimationFrame(() => {
        window.scrollTo(0, targetScroll);
      });
    });
  });
}

function getInputs() {
  const sliderIncome = Number(document.getElementById("income").value);
  const rawIncome = Number(document.getElementById("incomeInput")?.value);
  const income = Number.isFinite(rawIncome) && rawIncome >= 1000 ? rawIncome : sliderIncome;
  const startAge = Number(document.getElementById("startAge").value);
  const retireAge = Math.max(
    startAge + 5,
    Number(document.getElementById("retireAge").value)
  );
  const claimAge = Number(document.getElementById("claimAge").value);
  const usWeight = Number(document.getElementById("usWeight").value) / 100;
  const bondWeight = Number(document.getElementById("bondWeight").value) / 100;
  const contribRate = Number(document.getElementById("contribRate").value) / 100;
  const wdRate = Number(document.getElementById("wdRate").value) / 100;
  const applyTrustFundCut = document.getElementById("ssCutToggle").checked;
  const useGuardrails = document.getElementById("guardrailToggle").checked;
  const guardrailTrim = Number(document.getElementById("guardrailTrim")?.value || 10);
  const guardrailMode =
    document.querySelector('input[name="guardrailMode"]:checked')?.value || "bad_market";
  const retireHorizon = Number(document.getElementById("retireHorizon").value);
  const numTrials = Number(document.getElementById("numTrials").value);
  const useLogScale = document.getElementById("logScaleToggle").checked;

  return {
    income,
    startAge,
    retireAge,
    careerYears: retireAge - startAge,
    claimAge,
    usWeight,
    intlWeight: 1 - usWeight,
    bondWeight,
    contribRate,
    wdRate,
    applyTrustFundCut,
    useGuardrails,
    guardrailTrim,
    guardrailMode,
    retireHorizon,
    numTrials,
    useLogScale,
  };
}

function updateLabels(inp) {
  const incomeInputEl = document.getElementById("incomeInput");
  if (incomeInputEl && document.activeElement !== incomeInputEl) {
    incomeInputEl.value = Math.round(inp.income);
  }
  const incomeSliderEl = document.getElementById("income");
  if (incomeSliderEl) {
    incomeSliderEl.value = Math.min(184500, Math.max(20000, inp.income));
  }
  document.getElementById("startAgeVal").textContent = inp.startAge;
  document.getElementById("retireAgeVal").textContent = inp.retireAge;

  const claimText =
    inp.claimAge === 67
      ? "67 (Full Benefit)"
      : inp.claimAge < 67
      ? `${inp.claimAge} (Early / Reduced)`
      : `${inp.claimAge} (Delayed / Bonus)`;
  document.getElementById("claimAgeVal").textContent = claimText;

  document.getElementById("usWeightVal").textContent = `${Math.round(
    inp.usWeight * 100
  )}% U.S. / ${Math.round(inp.intlWeight * 100)}% Int'l`;
  document.getElementById("bondWeightVal").textContent = `${Math.round(
    inp.bondWeight * 100
  )}% Bonds`;

  const annualSave = inp.income * inp.contribRate;
  document.getElementById("contribRateVal").textContent = `${Math.round(
    inp.contribRate * 100
  )}% (${fmtMoney(annualSave)}/yr)`;

  document.getElementById("wdRateVal").textContent = `${(inp.wdRate * 100).toFixed(1)}%`;
  document.getElementById("retireHorizonVal").textContent = `${inp.retireHorizon} yrs`;
  document.getElementById("numTrialsVal").textContent =
    inp.numTrials.toLocaleString("en-US");

  const trimValEl = document.getElementById("guardrailTrimVal");
  if (trimValEl) {
    trimValEl.textContent = `${inp.guardrailTrim.toFixed(1)}%`;
  }
}

function getPortfolioLabel(usWeight, bondWeight) {
  const bPct = Math.round(bondWeight * 100);
  const sPct = 100 - bPct;
  if (bPct === 0) {
    if (Math.round(usWeight * 100) === 100) return "100% U.S. Stocks";
    if (Math.round(usWeight * 100) === 0) return "100% Int'l Stocks";
    return "100% Global Stocks";
  }
  if (bPct === 100) return "100% Bonds";
  return `${sPct}% Stocks / ${bPct}% Bonds`;
}

function updateAll(mode = "eval") {
  if (!allSyncedSeries) return;
  const inp = getInputs();
  updateLabels(inp);

  // Exact synchronized compounded real returns over active historical period
  const customRealReturn = computeSyncedGeomReturn(
    activeSyncedSeries,
    inp.usWeight,
    inp.bondWeight
  );

  const annualSS = calculateAnnualSS({
    annualIncome: inp.income,
    yearsWorked: inp.careerYears,
    claimAge: inp.claimAge,
    applyTrustFundCut: inp.applyTrustFundCut,
  });

  const annualSavings = inp.income * inp.contribRate;

  // 4 Clear Strategies
  const fvCustom = futureValueMonthly(annualSavings, customRealReturn, inp.careerYears);
  const wdCustom = fvCustom * inp.wdRate;
  const totCustom = wdCustom + annualSS;

  const fvTdf = futureValueGlidepath(
    annualSavings,
    activeSyncedSeries,
    inp.startAge,
    inp.retireAge
  );
  const wdTdf = fvTdf * inp.wdRate;
  const totTdf = wdTdf + annualSS;

  const totSSOnly = annualSS;

  const fvPayroll = futureValueMonthly(
    inp.income * 0.124,
    customRealReturn,
    inp.careerYears
  );
  const wdPayroll = fvPayroll * inp.wdRate;

  const customLabel = getPortfolioLabel(inp.usWeight, inp.bondWeight);

  // Update KPI Cards
  document.getElementById("kpiSit1").textContent = `${fmtMoney(totCustom)}/yr`;
  document.getElementById("kpiSit1Sub").textContent = `Replaces ${(
    (totCustom / inp.income) *
    100
  ).toFixed(1)}% of income (${(customRealReturn * 100).toFixed(2)}% real)`;

  document.getElementById("kpiSit2").textContent = `${fmtMoney(totTdf)}/yr`;
  const diffTdf = totCustom - totTdf;
  const diffSign = diffTdf >= 0 ? "+" : "";
  document.getElementById("kpiSit2Sub").textContent = `Your mix earns ${diffSign}${fmtMoney(
    diffTdf
  )}/yr vs. Target-Date`;

  const colors = getThemeColors();

  // Update Comparison Table
  const rows = [
    {
      name: `1. Your Mix (${customLabel}) + Social Security`,
      shortName: "Your Mix + SS",
      desc: "Custom allocation",
      fv: fvCustom,
      wd: wdCustom,
      ss: annualSS,
      tot: totCustom,
      color: colors.p50,
    },
    {
      name: "2. Target-Date Fund (Glidepath) + Social Security",
      shortName: "Target-Date + SS",
      desc: "Vanguard TDF glidepath: 90% stocks when young, 50% at retirement, 30% in late retirement",
      fv: fvTdf,
      wd: wdTdf,
      ss: annualSS,
      tot: totTdf,
      color: colors.benchP50,
    },
    {
      name: "3. Social Security Only (No Investing)",
      shortName: "SS Only",
      desc: "Zero investment portfolio",
      fv: 0,
      wd: 0,
      ss: annualSS,
      tot: totSSOnly,
      color: colors.ssOnlyBar,
    },
    {
      name: `4. No Social Security (Invest 12.4% Payroll Tax in ${customLabel})`,
      shortName: "12.4% Tax Invested",
      desc: "Invest full FICA tax instead",
      fv: fvPayroll,
      wd: wdPayroll,
      ss: 0,
      tot: wdPayroll,
      color: colors.p90,
    },
  ];

  const tbody = document.querySelector("#comparisonTable tbody");
  tbody.innerHTML = rows
    .map(
      (r) => `
      <tr>
        <td>
          <strong style="color:${r.color}">
            <span class="strategy-name-full">${r.name}</span>
            <span class="strategy-name-short">${r.shortName}</span>
          </strong>
          ${r.desc ? `<div class="strategy-desc">${r.desc}</div>` : ""}
        </td>
        <td>${fmtMoney(r.fv)}</td>
        <td>${fmtMoney(r.wd)}/yr</td>
        <td>${fmtMoney(r.ss)}/yr</td>
        <td><strong>${fmtMoney(r.tot)}/yr</strong></td>
        <td>${((r.tot / inp.income) * 100).toFixed(1)}%</td>
      </tr>`
    )
    .join("");

  lastRows = rows;
  lastWorkingIncome = inp.income;
  drawBarChart(rows, inp.income);

  const totalYears = inp.careerYears + inp.retireHorizon;
  const needNewSequences =
    mode === "regenerate" ||
    !cachedMarketSequences ||
    cachedMarketSequences.totalYears !== totalYears ||
    cachedMarketSequences.numTrials !== inp.numTrials;

  if (needNewSequences) {
    cachedMarketSequences = generateMarketSequences(
      activeSyncedSeries,
      totalYears,
      inp.numTrials,
      5
    );
  }

  if (mode === "eval" || mode === "regenerate") {
    lastBootstrap = evaluatePortfoliosFromCache(cachedMarketSequences, {
      annualContrib: annualSavings,
      careerYears: inp.careerYears,
      usWeight: inp.usWeight,
      bondWeight: inp.bondWeight,
      wdRate: inp.wdRate,
      useGuardrails: inp.useGuardrails,
      guardrailTrim: inp.guardrailTrim,
      guardrailMode: inp.guardrailMode,
      startAge: inp.startAge,
      retireAge: inp.retireAge,
    });
    lastStartAge = inp.startAge;
    lastCareerYears = inp.careerYears;

    document.getElementById(
      "kpiSuccessCustom"
    ).textContent = `${lastBootstrap.customSuccessRate.toFixed(1)}%`;
    document.getElementById(
      "kpiSuccessCustomSub"
    ).textContent = `${customLabel} (${inp.numTrials.toLocaleString()} timelines)`;

    document.getElementById(
      "kpiSuccess6040"
    ).textContent = `${lastBootstrap.benchSuccessRate.toFixed(1)}%`;
    document.getElementById(
      "kpiSuccess6040Sub"
    ).textContent = `Vanguard TDF glidepath over ${inp.retireHorizon} yrs`;

    updateLegendAt(lastBootstrap.p50.length - 1);
    drawBootstrapChart(lastBootstrap, lastStartAge, lastCareerYears, inp.useLogScale);
  }
}

function updateLegendAt(idx) {
  if (!lastBootstrap) return;
  const setEl = (id, txt) => {
    const el = document.getElementById(id);
    if (el) el.textContent = txt;
  };
  setEl("legP90", fmtCompact(lastBootstrap.p90[idx]));
  setEl("legBenchP90", fmtCompact(lastBootstrap.benchP90[idx]));
  setEl("legP50", fmtCompact(lastBootstrap.p50[idx]));
  setEl("legBenchP50", fmtCompact(lastBootstrap.benchP50[idx]));
  setEl("legP10", fmtCompact(lastBootstrap.p10[idx]));
  setEl("legBenchP10", fmtCompact(lastBootstrap.benchP10[idx]));
}

function redrawBootstrapChart(hoverIdx = null) {
  if (!lastBootstrap) return;
  const useLog = Boolean(document.getElementById("logScaleToggle")?.checked);
  drawBootstrapChart(lastBootstrap, lastStartAge, lastCareerYears, useLog, hoverIdx);
}

function getThemeColors() {
  const isLight = document.documentElement.getAttribute("data-theme") === "light";
  return {
    isLight,
    grid: isLight ? "#e2e8f0" : "#1e293b",
    textMuted: isLight ? "#475569" : "#94a3b8",
    textPrimary: isLight ? "#0f172a" : "#f8fafc",
    textSecondary: isLight ? "#334155" : "#cbd5e1",
    p90: isLight ? "#047857" : "#10b981",
    benchP90: isLight ? "#10b981" : "#34d399",
    p50: isLight ? "#2563eb" : "#3b82f6",
    benchP50: isLight ? "#7c3aed" : "#a855f7",
    p10: isLight ? "#dc2626" : "#ef4444",
    benchP10: isLight ? "#d97706" : "#f59e0b",
    workingLine: isLight ? "#dc2626" : "#ef4444",
    workingLabel: isLight ? "#b91c1c" : "#f87171",
    ssOnlyBar: isLight ? "#64748b" : "#94a3b8",
  };
}

function drawBarChart(rows, workingIncome) {
  const canvas = document.getElementById("scenarioCanvas");
  const ctx = canvas.getContext("2d");
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);

  const isMobile = window.innerWidth <= 768;
  const colors = getThemeColors();
  const pad = { top: 28, right: 30, bottom: 45, left: 78 };
  const maxVal = Math.max(workingIncome, ...rows.map((r) => r.tot)) * 1.12;
  const chartW = W - pad.left - pad.right;
  const chartH = H - pad.top - pad.bottom;

  ctx.strokeStyle = colors.grid;
  ctx.fillStyle = colors.textMuted;
  ctx.font = isMobile ? "bold 16px sans-serif" : "12px sans-serif";
  for (let i = 0; i <= 4; i++) {
    const val = (maxVal / 4) * i;
    const y = pad.top + chartH - (val / maxVal) * chartH;
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(W - pad.right, y);
    ctx.stroke();

    let label;
    if (isMobile) {
      if (val <= 0) {
        label = "$0";
      } else {
        const kVal = Math.round(val / 1000);
        label = kVal === 0 ? "$0" : `$${kVal}k`;
      }
    } else {
      label = fmtMoney(val);
    }
    ctx.fillText(label, 8, y + (isMobile ? 5 : 4));
  }

  const incY = pad.top + chartH - (workingIncome / maxVal) * chartH;
  ctx.strokeStyle = colors.workingLine;
  ctx.setLineDash([5, 5]);
  ctx.beginPath();
  ctx.moveTo(pad.left, incY);
  ctx.lineTo(W - pad.right, incY);
  ctx.stroke();
  ctx.setLineDash([]);

  const barW = 105;
  const gap = (chartW - barW * rows.length) / (rows.length + 1);

  rows.forEach((r, idx) => {
    const x = pad.left + gap + idx * (barW + gap);
    const h = (r.tot / maxVal) * chartH;
    const y = pad.top + chartH - h;

    ctx.fillStyle = r.color;
    ctx.fillRect(x, y, barW, h);

    ctx.fillStyle = colors.textPrimary;
    ctx.font = isMobile ? "bold 18px sans-serif" : "bold 12px sans-serif";
    ctx.textAlign = "center";

    let barLabel;
    if (isMobile) {
      if (r.tot <= 0) {
        barLabel = "$0";
      } else {
        const roundedHundred = Math.round(r.tot / 100) / 10;
        barLabel = `$${parseFloat(roundedHundred.toFixed(1))}k`;
      }
    } else {
      barLabel = fmtMoney(r.tot);
    }
    ctx.fillText(barLabel, x + barW / 2, y - (isMobile ? 8 : 6));

    ctx.fillStyle = colors.textSecondary;
    ctx.font = isMobile ? "bold 13px sans-serif" : "11px sans-serif";
    ctx.fillText(r.shortName, x + barW / 2, H - (isMobile ? 16 : 18));
    ctx.textAlign = "left";
  });

  // Draw working income label below $0 on bottom-left, connected to dashed red line
  const labelText = isMobile
    ? `Working Income ($${Math.round(workingIncome / 1000)}k)`
    : `Working Income (${fmtMoney(workingIncome)})`;
  ctx.font = isMobile ? "bold 13px sans-serif" : "bold 11px sans-serif";
  const zeroY = pad.top + chartH;
  const labelY = zeroY + 22; // positioned cleanly under $0
  const labelX = 8; // aligned with Y-axis tick labels

  // Connector line from the working income dashed line down to the label below $0
  ctx.strokeStyle = colors.isLight ? "rgba(220, 38, 38, 0.75)" : "rgba(239, 68, 68, 0.75)";
  ctx.lineWidth = 1.5;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(pad.left, incY);
  ctx.lineTo(pad.left - 12, incY);
  ctx.lineTo(pad.left - 12, labelY - 4);
  ctx.lineTo(pad.left - 4, labelY - 4);
  ctx.stroke();
  ctx.setLineDash([]);

  // Small indicator node at the line start
  ctx.fillStyle = colors.workingLine;
  ctx.beginPath();
  ctx.arc(pad.left, incY, 3, 0, Math.PI * 2);
  ctx.fill();

  // Label text under $0
  ctx.fillStyle = colors.workingLabel;
  ctx.textAlign = "left";
  ctx.fillText(labelText, labelX, labelY);
}

function drawBootstrapChart(boot, startAge, careerYears, useLogScale, hoverIdx = null) {
  const canvas = document.getElementById("bootstrapCanvas");
  const ctx = canvas.getContext("2d");
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);

  const isMobile = window.innerWidth <= 768;
  const colors = getThemeColors();
  const pad = {
    top: 32,
    right: 30,
    bottom: isMobile ? 44 : 40,
    left: isMobile ? 96 : 85,
  };
  const chartW = W - pad.left - pad.right;
  const chartH = H - pad.top - pad.bottom;

  const maxVal =
    Math.max(...boot.p90, ...boot.benchP90, 100000) * 1.1;
  const n = boot.p50.length - 1;

  const minLog = 4; // $10k floor for log scale
  const maxLog = Math.max(6, Math.ceil(Math.log10(maxVal)));

  const valToY = (v) => {
    if (!useLogScale) {
      return pad.top + chartH - (Math.max(0, v) / maxVal) * chartH;
    }
    const clamped = Math.max(Math.pow(10, minLog), v);
    const ratio = (Math.log10(clamped) - minLog) / (maxLog - minLog);
    return pad.top + chartH - Math.min(1, Math.max(0, ratio)) * chartH;
  };

  ctx.strokeStyle = colors.grid;
  ctx.fillStyle = colors.textMuted;
  ctx.font = isMobile ? "bold 20px sans-serif" : "12px sans-serif";

  if (!useLogScale) {
    for (let i = 0; i <= 4; i++) {
      const val = (maxVal / 4) * i;
      const y = valToY(val);
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(W - pad.right, y);
      ctx.stroke();
      ctx.fillText(fmtCompact(val), isMobile ? 8 : 10, y + (isMobile ? 6 : 4));
    }
  } else {
    for (let exp = minLog; exp <= maxLog; exp++) {
      const val = Math.pow(10, exp);
      const y = valToY(val);
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(W - pad.right, y);
      ctx.stroke();
      ctx.fillText(fmtCompact(val), isMobile ? 8 : 10, y + (isMobile ? 6 : 4));
    }
  }

  // Retirement vertical line
  const retireX = pad.left + (careerYears / n) * chartW;
  ctx.strokeStyle = colors.isLight ? "#94a3b8" : "#64748b";
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(retireX, pad.top);
  ctx.lineTo(retireX, pad.top + chartH);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = colors.textSecondary;
  ctx.font = isMobile ? "bold 17px sans-serif" : "12px sans-serif";
  ctx.fillText(`Retire (Age ${startAge + careerYears})`, retireX + (isMobile ? 8 : 6), pad.top + (isMobile ? 18 : 14));

  // Sampled Period indicator in top-right
  ctx.fillStyle = colors.textMuted;
  ctx.font = isMobile ? "bold 16px sans-serif" : "11px sans-serif";
  ctx.textAlign = "right";
  ctx.fillText(`Sampled Data: ${currentStartYear}–${currentEndYear}`, W - pad.right, isMobile ? pad.top - 8 : pad.top - 10);
  ctx.textAlign = "left";

  const drawLine = (arr, color, width = 2.5, dashed = false) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    if (dashed) ctx.setLineDash([6, 4]);
    ctx.beginPath();
    arr.forEach((v, i) => {
      const x = pad.left + (i / n) * chartW;
      const y = valToY(v);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.setLineDash([]);
  };

  // Best 10% (90th percentile): Solid Green for Your Mix vs Dashed Green for TDF
  drawLine(boot.p90, colors.p90, 2.2, false);
  drawLine(boot.benchP90, colors.benchP90, 2, true);

  // Typical / Median (50th percentile): Solid Blue for Your Mix vs Dashed Purple for TDF
  drawLine(boot.p50, colors.p50, 2.8, false);
  drawLine(boot.benchP50, colors.benchP50, 2.2, true);

  // Worst 10% (10th percentile): Solid Red for Your Mix vs Dashed Amber for TDF
  drawLine(boot.p10, colors.p10, 2, false);
  drawLine(boot.benchP10, colors.benchP10, 2, true);

  // X-axis age labels
  ctx.fillStyle = colors.textMuted;
  ctx.font = isMobile ? "bold 18px sans-serif" : "12px sans-serif";
  ctx.textAlign = "center";
  for (let i = 0; i <= 5; i++) {
    const idx = Math.round((n / 5) * i);
    const x = pad.left + (idx / n) * chartW;
    ctx.fillText(`Age ${startAge + idx}`, x, H - (isMobile ? 12 : 14));
  }
  ctx.textAlign = "left";

  if (hoverIdx !== null && hoverIdx >= 0 && hoverIdx <= n) {
    const hx = pad.left + (hoverIdx / n) * chartW;
    ctx.strokeStyle = colors.isLight ? "rgba(15, 23, 42, 0.35)" : "rgba(248, 250, 252, 0.45)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(hx, pad.top);
    ctx.lineTo(hx, pad.top + chartH);
    ctx.stroke();

    [
      { arr: boot.p90, color: colors.p90 },
      { arr: boot.benchP90, color: colors.benchP90 },
      { arr: boot.p50, color: colors.p50 },
      { arr: boot.benchP50, color: colors.benchP50 },
      { arr: boot.p10, color: colors.p10 },
      { arr: boot.benchP10, color: colors.benchP10 },
    ].forEach((s) => {
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(hx, valToY(s.arr[hoverIdx]), isMobile ? 6 : 4.5, 0, Math.PI * 2);
      ctx.fill();
    });

    const ageText = `Age ${startAge + hoverIdx}`;
    ctx.font = isMobile ? "bold 22px sans-serif" : "bold 13px sans-serif";
    const textMetrics = ctx.measureText(ageText);
    const badgeW = textMetrics.width + (isMobile ? 22 : 12);
    const badgeH = isMobile ? 32 : 20;
    let badgeX = hx + (isMobile ? 10 : 8);
    if (badgeX + badgeW > W - pad.right) {
      badgeX = hx - badgeW - (isMobile ? 10 : 8);
    }
    const badgeY = pad.top + (isMobile ? 12 : 16);

    // High-contrast pill background badge
    ctx.fillStyle = colors.isLight ? "rgba(255, 255, 255, 0.95)" : "rgba(15, 23, 42, 0.95)";
    ctx.strokeStyle = colors.isLight ? "#cbd5e1" : "#475569";
    ctx.lineWidth = 1.5;
    if (ctx.roundRect) {
      ctx.beginPath();
      ctx.roundRect(badgeX, badgeY, badgeW, badgeH, isMobile ? 6 : 4);
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.fillRect(badgeX, badgeY, badgeW, badgeH);
      ctx.strokeRect(badgeX, badgeY, badgeW, badgeH);
    }

    ctx.fillStyle = colors.textPrimary;
    ctx.textAlign = "center";
    ctx.fillText(ageText, badgeX + badgeW / 2, badgeY + badgeH / 2 + (isMobile ? 7 : 4));
    ctx.textAlign = "left";
  }
}

function syncPresetButtons(usVal, bondVal) {
  document.querySelectorAll(".preset-btn").forEach((btn) => {
    const isMatch =
      Number(btn.dataset.us) === Number(usVal) &&
      Number(btn.dataset.bond) === Number(bondVal);
    btn.classList.toggle("active", isMatch);
  });
}

function updateBootstrapCardDesc(s = currentStartYear, e = currentEndYear) {
  const bootDesc = document.getElementById("bootstrapChartDesc");
  if (!bootDesc) return;
  const numTrials = Number(document.getElementById("numTrials")?.value) || 10000;
  const formattedTrials = numTrials.toLocaleString("en-US");
  const isMobile = window.innerWidth <= 768;
  if (isMobile) {
    bootDesc.textContent = `How it works: We stitch random 5-year blocks of ${s}–${e} market history across your career and retirement, syncing the U.S. and 15 countries so global crashes and inflation hit together—then rank ${formattedTrials} simulated lifetimes from worst to best.`;
  } else {
    bootDesc.textContent = `How this works: To build one lifetime, the simulator picks random 5-year chunks of real market history (${s}–${e}) and stitches them together back-to-back across your working and retirement years. Every 5-year chunk is applied to the U.S. and all 15 international countries at the exact same time so global crashes and inflation waves hit together—then we repeat that across ${formattedTrials} lifetimes and rank the outcomes from worst to best.`;
  }
}

function bindSlider(id, changeMode, onInputExtra = null) {
  const el = document.getElementById(id);
  if (!el) return;
  el.addEventListener("input", () => {
    if (onInputExtra) onInputExtra();
    updateAll("none");
  });
  el.addEventListener("change", () => updateAll(changeMode));
}

function bindSliderAndPresetControls() {
  // Duration sliders alter total years, so regenerate timelines on change
  ["startAge", "retireAge", "retireHorizon"].forEach((id) => bindSlider(id, "regenerate"));

  // Synced Annual Income slider + inline editable input
  const incomeSlider = document.getElementById("income");
  const incomeInput = document.getElementById("incomeInput");
  if (incomeSlider && incomeInput) {
    const syncSliderFromInput = () => {
      const val = Number(incomeInput.value);
      if (Number.isFinite(val) && val > 0) {
        incomeSlider.value = Math.min(184500, Math.max(20000, val));
      }
    };
    const commitIncomeInput = () => {
      const raw = Number(incomeInput.value);
      const clamped = Number.isFinite(raw) && raw > 0
        ? Math.max(1000, Math.min(5000000, Math.round(raw)))
        : Number(incomeSlider.value) || 64000;
      incomeInput.value = clamped;
      incomeSlider.value = Math.min(184500, Math.max(20000, clamped));
      updateAll("eval");
    };

    incomeSlider.addEventListener("input", () => {
      incomeInput.value = incomeSlider.value;
      updateAll("none");
    });
    incomeSlider.addEventListener("change", () => {
      incomeInput.value = incomeSlider.value;
      updateAll("eval");
    });
    incomeInput.addEventListener("input", () => {
      syncSliderFromInput();
      updateAll("none");
    });
    incomeInput.addEventListener("change", commitIncomeInput);
    incomeInput.addEventListener("blur", commitIncomeInput);
  }

  // Remaining financial sliders evaluate over cached timelines
  ["claimAge", "contribRate", "wdRate"].forEach((id) => bindSlider(id, "eval"));

  const syncWeightsPreset = () =>
    syncPresetButtons(
      document.getElementById("usWeight").value,
      document.getElementById("bondWeight").value
    );
  ["usWeight", "bondWeight"].forEach((id) => bindSlider(id, "eval", syncWeightsPreset));

  document.querySelectorAll(".preset-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.getElementById("usWeight").value = btn.dataset.us;
      document.getElementById("bondWeight").value = btn.dataset.bond;
      syncPresetButtons(btn.dataset.us, btn.dataset.bond);
      updateAll("eval");
    });
  });

  // Social Security cut toggle updates static SS KPIs and bars only
  document.getElementById("ssCutToggle").addEventListener("change", () => {
    updateAll("none");
  });
}

function bindGuardrailControls() {
  const guardrailToggle = document.getElementById("guardrailToggle");
  const guardrailControls = document.getElementById("guardrailControls");
  const guardrailTrim = document.getElementById("guardrailTrim");

  const syncGuardrailState = () => {
    if (!guardrailToggle || !guardrailControls) return;
    const isChecked = guardrailToggle.checked;
    guardrailControls.classList.toggle("disabled-state", !isChecked);
    if (guardrailTrim) guardrailTrim.disabled = !isChecked;
    document.querySelectorAll('input[name="guardrailMode"]').forEach((r) => {
      r.disabled = !isChecked;
    });
  };

  if (guardrailToggle && guardrailControls) {
    syncGuardrailState();
    guardrailToggle.addEventListener("change", () => {
      syncGuardrailState();
      updateAll("eval");
    });
  }

  if (guardrailTrim) {
    bindSlider("guardrailTrim", "eval", () => {
      const valEl = document.getElementById("guardrailTrimVal");
      if (valEl) valEl.textContent = `${Number(guardrailTrim.value).toFixed(1)}%`;
    });
  }

  document.querySelectorAll('input[name="guardrailMode"]').forEach((radio) => {
    radio.addEventListener("change", () => updateAll("eval"));
  });
}

function bindDateAndRunControls() {
  document.getElementById("numTrials").addEventListener("change", () => {
    updateBootstrapCardDesc();
    updateAll("regenerate");
  });

  document.getElementById("logScaleToggle").addEventListener("change", () => {
    redrawBootstrapChart(null);
  });

  const startYearEl = document.getElementById("startYearInput");
  const endYearEl = document.getElementById("endYearInput");
  const historyPeriodEl = document.getElementById("historyPeriodVal");

  const refreshHistoryPeriodLabel = () => {
    if (!historyPeriodEl || !startYearEl || !endYearEl) return;
    const s = parseInt(startYearEl.value, 10) || 1871;
    const e = parseInt(endYearEl.value, 10) || 2020;
    historyPeriodEl.textContent = `${s}–${e}`;
  };

  if (startYearEl && endYearEl) {
    startYearEl.addEventListener("input", refreshHistoryPeriodLabel);
    endYearEl.addEventListener("input", refreshHistoryPeriodLabel);
  }

  const resetDateBtn = document.getElementById("resetDateBtn");
  if (resetDateBtn && startYearEl && endYearEl) {
    resetDateBtn.addEventListener("click", () => {
      startYearEl.value = 1871;
      endYearEl.value = 2020;
      refreshHistoryPeriodLabel();
    });
  }

  document.getElementById("rerunBtn").addEventListener("click", () => {
    if (allSyncedSeries && startYearEl && endYearEl) {
      let s = parseInt(startYearEl.value, 10);
      let e = parseInt(endYearEl.value, 10);
      if (isNaN(s)) s = 1871;
      if (isNaN(e)) e = 2020;

      s = Math.max(1871, Math.min(2015, s));
      e = Math.max(1876, Math.min(2020, e));
      if (s >= e) {
        if (s >= 2020) s = 2015;
        e = Math.min(2020, s + 5);
      }
      startYearEl.value = s;
      endYearEl.value = e;
      currentStartYear = s;
      currentEndYear = e;
      refreshHistoryPeriodLabel();

      const filtered = allSyncedSeries.filter((r) => r.y >= s && r.y <= e);
      activeSyncedSeries = filtered.length >= 5 ? filtered : allSyncedSeries;

      const scenDesc = document.getElementById("scenarioChartDesc");
      if (scenDesc) {
        scenDesc.textContent = `Uses exact synchronized historical compounded returns (${s}–${e}). Target-Date Fund uses Vanguard's 90% stocks → 50% at retirement → 30% in late retirement glidepath.`;
      }
      updateBootstrapCardDesc(s, e);
    }
    updateAll("regenerate");
  });
}

function bindBootstrapInteractions() {
  const bootCanvas = document.getElementById("bootstrapCanvas");
  if (bootCanvas) {
    let lastHoverIdx = null;

    const handlePointer = (clientX) => {
      if (!lastBootstrap) return;
      const isMobile = window.innerWidth <= 768;
      const rect = bootCanvas.getBoundingClientRect();
      const pointerX = (clientX - rect.left) * (bootCanvas.width / rect.width);
      const padLeft = isMobile ? 96 : 85;
      const chartW = bootCanvas.width - padLeft - 30;
      const n = lastBootstrap.p50.length - 1;
      const idx = Math.round(((pointerX - padLeft) / chartW) * n);
      if (idx >= 0 && idx <= n && idx !== lastHoverIdx) {
        lastHoverIdx = idx;
        updateLegendAt(idx);
        redrawBootstrapChart(idx);
      }
    };

    const resetPointer = () => {
      if (!lastBootstrap || lastHoverIdx === null) return;
      lastHoverIdx = null;
      updateLegendAt(lastBootstrap.p50.length - 1);
      redrawBootstrapChart(null);
    };

    bootCanvas.addEventListener("mousemove", (e) => handlePointer(e.clientX));
    bootCanvas.addEventListener("mouseleave", resetPointer);

    bootCanvas.addEventListener("touchstart", (e) => {
      if (e.touches?.[0]) handlePointer(e.touches[0].clientX);
    }, { passive: true });

    bootCanvas.addEventListener("touchmove", (e) => {
      if (e.touches?.[0]) handlePointer(e.touches[0].clientX);
    }, { passive: true });

    bootCanvas.addEventListener("touchend", resetPointer, { passive: true });
  }

  // Copy to Clipboard button: composites #bootstrapCanvas and the 3 summary boxes below it
  const copyChartBtn = document.getElementById("copyChartBtn");
  if (!copyChartBtn) return;

  copyChartBtn.addEventListener("click", () => {
    if (!lastBootstrap) return;
    const canvas = document.getElementById("bootstrapCanvas");
    if (!canvas) return;

    const isLight = document.documentElement.getAttribute("data-theme") === "light";
    const exportCanvas = document.createElement("canvas");
    exportCanvas.width = 820;
    exportCanvas.height = 460;
    const expCtx = exportCanvas.getContext("2d");

    expCtx.fillStyle = isLight ? "#ffffff" : "#0f172a";
    expCtx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);
    expCtx.drawImage(canvas, 0, 0);

    expCtx.strokeStyle = isLight ? "#e2e8f0" : "#1e293b";
    expCtx.lineWidth = 1;
    expCtx.beginPath();
    expCtx.moveTo(20, 328);
    expCtx.lineTo(800, 328);
    expCtx.stroke();

    const boxW = 246;
    const boxH = 100;
    const boxY = 340;
    const startX = 20;
    const gap = 17;
    const isMobile = window.innerWidth <= 768;

    const colors = getThemeColors();
    const boxes = [
      {
        title: isMobile ? "Best 10%" : "Best 10% (90th Percentile)",
        items: [
          { label: "Your Mix:", val: document.getElementById("legP90")?.textContent || "—", color: colors.p90 },
          { label: "TDF:", val: document.getElementById("legBenchP90")?.textContent || "—", color: colors.benchP90 },
        ],
      },
      {
        title: isMobile ? "Typical / Median" : "Typical / Median (50th)",
        items: [
          { label: "Your Mix:", val: document.getElementById("legP50")?.textContent || "—", color: colors.p50 },
          { label: "TDF:", val: document.getElementById("legBenchP50")?.textContent || "—", color: colors.benchP50 },
        ],
      },
      {
        title: isMobile ? "Worst 10%" : "Worst 10% (10th Percentile)",
        items: [
          { label: "Your Mix:", val: document.getElementById("legP10")?.textContent || "—", color: colors.p10 },
          { label: "TDF:", val: document.getElementById("legBenchP10")?.textContent || "—", color: colors.benchP10 },
        ],
      },
    ];

    boxes.forEach((box, i) => {
      const bx = startX + i * (boxW + gap);
      expCtx.fillStyle = isLight ? "#f8fafc" : "#1e293b";
      expCtx.strokeStyle = isLight ? "#d8e0ea" : "#334155";
      expCtx.lineWidth = 1;
      if (expCtx.roundRect) {
        expCtx.beginPath();
        expCtx.roundRect(bx, boxY, boxW, boxH, 8);
        expCtx.fill();
        expCtx.stroke();
      } else {
        expCtx.fillRect(bx, boxY, boxW, boxH);
        expCtx.strokeRect(bx, boxY, boxW, boxH);
      }

      expCtx.fillStyle = isLight ? "#0f172a" : "#f8fafc";
      expCtx.font = "bold 13px sans-serif";
      expCtx.textAlign = "center";
      expCtx.fillText(box.title, bx + boxW / 2, boxY + 24);

      box.items.forEach((item, itemIdx) => {
        const itemY = boxY + 54 + itemIdx * 26;
        expCtx.fillStyle = item.color;
        expCtx.beginPath();
        expCtx.arc(bx + 26, itemY - 4, 4.5, 0, Math.PI * 2);
        expCtx.fill();

        expCtx.fillStyle = isLight ? "#64748b" : "#94a3b8";
        expCtx.font = "13px sans-serif";
        expCtx.textAlign = "left";
        expCtx.fillText(item.label, bx + 38, itemY);

        expCtx.fillStyle = isLight ? "#0f172a" : "#f8fafc";
        expCtx.font = "bold 14px sans-serif";
        expCtx.fillText(item.val, bx + 112, itemY);
      });
    });

    const setButtonCopied = (msg = "✓ Copied!") => {
      const btnText = copyChartBtn.querySelector(".copy-btn-text");
      if (!btnText) return;
      const original = btnText.textContent;
      btnText.textContent = msg;
      copyChartBtn.classList.add("copied");
      setTimeout(() => {
        btnText.textContent = original;
        copyChartBtn.classList.remove("copied");
      }, 2200);
    };

    exportCanvas.toBlob(async (blob) => {
      if (!blob) return;
      try {
        if (navigator.clipboard && window.ClipboardItem) {
          await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
          setButtonCopied("✓ Copied Graph!");
          return;
        }
        throw new Error("ClipboardItem not supported");
      } catch (err) {
        try {
          const summaryText =
            `16-Country Stress Test Summary:\n` +
            `${boxes[0].title}: Your Mix ${boxes[0].items[0].val} | TDF ${boxes[0].items[1].val}\n` +
            `${boxes[1].title}: Your Mix ${boxes[1].items[0].val} | TDF ${boxes[1].items[1].val}\n` +
            `${boxes[2].title}: Your Mix ${boxes[2].items[0].val} | TDF ${boxes[2].items[1].val}`;
          await navigator.clipboard.writeText(summaryText);
          setButtonCopied("✓ Copied Text!");
        } catch (textErr) {
          console.warn("Clipboard copy failed", err, textErr);
        }
      }
    }, "image/png");
  });
}

function bindThemeToggle() {
  const themeToggleBtn = document.getElementById("themeToggleBtn");
  if (!themeToggleBtn) return;

  const iconEl = themeToggleBtn.querySelector(".theme-icon");
  const textEl = themeToggleBtn.querySelector(".theme-text");

  const applyTheme = (theme) => {
    document.documentElement.setAttribute("data-theme", theme);
    if (iconEl && textEl) {
      const isLight = theme === "light";
      iconEl.textContent = isLight ? "🌙" : "☀️";
      textEl.textContent = isLight ? "Dark" : "Light";
      themeToggleBtn.title = isLight ? "Switch to Dark mode" : "Switch to Light mode";
    }
    if (lastRows) updateAll("none");
    redrawBootstrapChart(null);
    renderCountriesView();
  };

  // Always load the website with dark mode on
  applyTheme("dark");

  themeToggleBtn.addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme");
    applyTheme(current === "light" ? "dark" : "light");
  });
}

function bindControls() {
  bindSliderAndPresetControls();
  bindGuardrailControls();
  bindDateAndRunControls();
  bindBootstrapInteractions();
  bindThemeToggle();

  updateBootstrapCardDesc();
  let lastWasMobile = window.innerWidth <= 768;
  window.addEventListener("resize", () => {
    const isMobile = window.innerWidth <= 768;
    if (isMobile === lastWasMobile) return;
    lastWasMobile = isMobile;
    updateBootstrapCardDesc(currentStartYear, currentEndYear);
    if (lastRows && lastWorkingIncome) drawBarChart(lastRows, lastWorkingIncome);
    redrawBootstrapChart(null);
  });
}

init();