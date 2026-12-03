/**
 * 16-Country Data tab: horizontal bar chart + sortable table.
 * Exports initCountriesView() and renderCountriesView().
 */

let jst = null;
let currencyMode = "local"; // "local" or "usd"
let sortCol = "eq";
let sortAsc = false;
let countryStats = [];
let tableDirty = true;
let lastChartKey = "";

const COUNTRY_ORDER = [
  "AUS", "BEL", "CHE", "DEU", "DNK", "ESP", "FIN", "FRA",
  "GBR", "ITA", "JPN", "NLD", "NOR", "PRT", "SWE", "USA",
];

/* ── helpers ─────────────────────────────────────────────────── */

function fmtPct(v) {
  return (v * 100).toFixed(2) + "%";
}

function fmtMoney(n) {
  return "$" + Math.round(n).toLocaleString("en-US");
}

/* ── build per-country stats ─────────────────────────────────── */

function buildStats() {
  countryStats = [];
  for (const iso of COUNTRY_ORDER) {
    const obj = jst.countries[iso];
    if (!obj) continue;

    const returns = obj.returns;
    const eqKey = currencyMode === "usd" ? "eq_usd" : "eq";
    const bdKey = currencyMode === "usd" ? "bd_usd" : "bd";

    let eqLogSum = 0;
    let bdLogSum = 0;
    let blLogSum = 0;
    let bestVal = -Infinity;
    let bestYear = "";
    let worstVal = Infinity;
    let worstYear = "";

    for (const r of returns) {
      const eq = r[eqKey];
      const bd = r[bdKey];
      const bl = r.bl;

      eqLogSum += Math.log(1 + (eq < -0.99 ? -0.99 : eq));
      bdLogSum += Math.log(1 + (bd < -0.99 ? -0.99 : bd));
      blLogSum += Math.log(1 + (bl < -0.99 ? -0.99 : bl));

      if (eq > bestVal) {
        bestVal = eq;
        const sign = eq > 0 ? "+" : "";
        bestYear = `${r.y} (${sign}${(eq * 100).toFixed(1)}%)`;
      }
      if (eq < worstVal) {
        worstVal = eq;
        worstYear = `${r.y} (${(eq * 100).toFixed(1)}%)`;
      }
    }

    const n = returns.length || 1;
    const eqGeom = Math.exp(eqLogSum / n) - 1;
    const bdGeom = Math.exp(bdLogSum / n) - 1;
    const blGeom = Math.exp(blLogSum / n) - 1;

    // Growth of $10k over 40 years at the geometric stock return
    const growth40 = 10000 * Math.pow(1 + eqGeom, 40);

    countryStats.push({
      iso,
      name: obj.name,
      startYear: obj.startYear,
      endYear: obj.endYear,
      eq: eqGeom,
      bd: bdGeom,
      bl: blGeom,
      best: bestVal,
      bestLabel: bestYear,
      worst: worstVal,
      worstLabel: worstYear,
      growth40,
    });
  }
  tableDirty = true;
}

/* ── draw horizontal bar chart ───────────────────────────────── */

function drawChart() {
  const canvas = document.getElementById("countriesCanvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);

  const sorted = [...countryStats].sort((a, b) => b.eq - a.eq);

  const pad = { top: 15, right: 50, bottom: 20, left: 110 };
  const chartW = W - pad.left - pad.right;
  const chartH = H - pad.top - pad.bottom;
  const barH = Math.min(22, chartH / sorted.length - 4);
  const gap = (chartH - barH * sorted.length) / (sorted.length + 1);

  const maxVal = Math.max(...sorted.map((c) => Math.max(c.eq, c.bd)), 0.01) * 1.15;
  const minVal = Math.min(0, ...sorted.map((c) => Math.min(c.eq, c.bd))) * 1.15;
  const range = maxVal - minVal;

  const xScale = (v) => pad.left + ((v - minVal) / range) * chartW;
  const zeroX = xScale(0);

  const isLight = document.documentElement.getAttribute("data-theme") === "light";
  const colors = {
    grid: isLight ? "#e2e8f0" : "#1e293b",
    gridText: isLight ? "#475569" : "#94a3b8",
    countryText: isLight ? "#0f172a" : "#f8fafc",
    valText: isLight ? "#334155" : "#cbd5e1",
    avgLine: isLight ? "#059669" : "#10b981",
    stockBar: isLight ? "#2563eb" : "#3b82f6",
    bondBar: isLight ? "#7c3aed" : "#a855f7",
  };

  // Grid lines
  ctx.strokeStyle = colors.grid;
  ctx.fillStyle = colors.gridText;
  ctx.font = "11px sans-serif";
  for (let i = -5; i <= 15; i += 5) {
    const val = i / 100;
    if (val < minVal || val > maxVal) continue;
    const x = xScale(val);
    ctx.beginPath();
    ctx.moveTo(x, pad.top);
    ctx.lineTo(x, pad.top + chartH);
    ctx.stroke();
    ctx.fillText(`${i}%`, x - 10, H - 4);
  }

  // 16-country average dashed line
  const avgEq = countryStats.reduce((s, c) => s + c.eq, 0) / countryStats.length;
  const avgX = xScale(avgEq);
  ctx.strokeStyle = colors.avgLine;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  ctx.moveTo(avgX, pad.top);
  ctx.lineTo(avgX, pad.top + chartH);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.lineWidth = 1;

  const drawAssetBar = (xPos, yOffset, color) => {
    const w = xPos - zeroX;
    ctx.fillStyle = color;
    ctx.fillRect(w >= 0 ? zeroX : xPos, yOffset, Math.abs(w), barH * 0.48);
  };

  sorted.forEach((c, idx) => {
    const y = pad.top + gap + idx * (barH + gap);

    // Country label
    ctx.fillStyle = colors.countryText;
    ctx.font = "bold 12px sans-serif";
    ctx.textAlign = "right";
    ctx.fillText(c.name, pad.left - 8, y + barH / 2 + 4);

    // Stock bar and Bond bar
    const eqX = xScale(c.eq);
    const bdX = xScale(c.bd);
    drawAssetBar(eqX, y, colors.stockBar);
    drawAssetBar(bdX, y + barH * 0.52, colors.bondBar);

    // Value labels
    ctx.textAlign = "left";
    ctx.fillStyle = colors.valText;
    ctx.font = "bold 10px sans-serif";
    const labelX = Math.max(eqX, bdX) + 4;
    ctx.fillText(`${(c.eq * 100).toFixed(1)}%`, labelX, y + barH * 0.4);
    ctx.fillText(`${(c.bd * 100).toFixed(1)}%`, labelX, y + barH * 0.95);
  });

  ctx.textAlign = "left";
}

/* ── render sortable table ───────────────────────────────────── */

function renderTable() {
  const tbody = document.querySelector("#countriesTable tbody");
  if (!tbody) return;

  const sorted = [...countryStats].sort((a, b) => {
    let va = a[sortCol];
    let vb = b[sortCol];
    if (sortCol === "name") {
      va = a.name;
      vb = b.name;
      return sortAsc ? va.localeCompare(vb) : vb.localeCompare(va);
    }
    return sortAsc ? va - vb : vb - va;
  });

  tbody.innerHTML = sorted
    .map(
      (c) => `
    <tr>
      <td><strong>${c.name}</strong></td>
      <td>${c.startYear}–${c.endYear}</td>
      <td class="${c.eq >= 0 ? "pos" : "neg"}">${fmtPct(c.eq)}</td>
      <td class="${c.bd >= 0 ? "pos" : "neg"}">${fmtPct(c.bd)}</td>
      <td class="${c.bl >= 0 ? "pos" : "neg"}">${fmtPct(c.bl)}</td>
      <td class="pos">${c.bestLabel}</td>
      <td class="neg">${c.worstLabel}</td>
      <td class="pos">${fmtMoney(c.growth40)}</td>
    </tr>`
    )
    .join("");
  tableDirty = false;
}

/* ── public API ──────────────────────────────────────────────── */

export function initCountriesView(jstData) {
  jst = jstData;
  buildStats();

  // Currency toggle buttons
  document.querySelectorAll(".curr-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document
        .querySelectorAll(".curr-btn")
        .forEach((b) => b.classList.toggle("active", b === btn));
      currencyMode = btn.dataset.mode;
      buildStats();
      renderCountriesView();
    });
  });

  // Sortable table headers
  document.querySelectorAll("#countriesTable th[data-sort]").forEach((th) => {
    th.addEventListener("click", () => {
      const col = th.dataset.sort;
      if (sortCol === col) {
        sortAsc = !sortAsc;
      } else {
        sortCol = col;
        sortAsc = false;
      }
      renderTable();
    });
  });
}

export function renderCountriesView() {
  if (!jst) return;
  const theme = document.documentElement.getAttribute("data-theme") || "dark";
  const chartKey = `${currencyMode}_${theme}`;
  if (chartKey !== lastChartKey) {
    drawChart();
    lastChartKey = chartKey;
  }
  if (tableDirty) renderTable();
}
