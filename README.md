# Retirement Strategy Simulator

A zero-dependency lifecycle investing and retirement simulator built on **149 synchronized years (1871–2020)** of inflation-adjusted returns across **16 developed economies**. It models full career-plus-retirement timelines to test **global equity mixes**, **Target-Date Fund (TDF) glidepaths**, **Social Security**, and **flexible spending rules** against real historical crashes and inflation shocks.

---

## Why This Project Exists

### Challenging "The Status Quo"
Over 98% of auto-enrolled 401(k) plans default workers into Target-Date Funds (TDFs), and ~60% of 401(k) investors hold 100% of their savings in one—gliding from 90% stocks down to 50/50 at retirement and 30% stocks / 53% bonds / 17% bills later in life.

In *Beyond the Status Quo: A Critical Assessment of Lifecycle Investment Advice* (2025), **Anarkulova, Cederburg, and O'Doherty** analyzed full lifecycles across **39 countries (1890–2023)** and found:
- Shifting 50%–70% into government bonds at peak portfolio size starves compounding when it matters most.
- Historical international real bond returns (~0.5%–1.4%/yr) leave multi-decade retirements exposed to inflation erosion.
- Matching the retirement spending of a 100% global equity strategy required TDF savers to save **~61%–63% more per paycheck** (~16.1% vs. 10.0%).

### Why JST 1871–2020 Instead of Cederburg's 39 Countries
Cederburg's 39-country series uses proprietary commercial data (*Global Financial Data* and *Morningstar Direct*) that cannot be redistributed publicly. To keep this tool **open, client-side, and verifiable**, we use the open-access **Jordà-Schularick-Taylor (JST) Macrohistory Database (Release 6, 1871–2020)** across 16 countries (`AUS`, `BEL`, `CHE`, `DEU`, `DNK`, `ESP`, `FIN`, `FRA`, `GBR`, `ITA`, `JPN`, `NLD`, `NOR`, `PRT`, `SWE`, `USA`).

Our 100k–200k trial runs on JST data confirm the same takeaways:
- Vanguard's TDF glidepath carries a **+48% to +55% savings-rate penalty** vs. 100% global equities (~14.8%–15.5% of pay vs. 10.0%).
- **60% U.S. / 40% International** equities cut annual volatility from **18.23%** (100% U.S.) to **15.62%** while keeping real compounded returns virtually identical (**6.88%/yr** vs. **6.82%/yr**).

---

## How the Engine Works

1. **Calendar-Synchronized Pairing (`buildSyncedSeries`):** Each year (`1871–2020`) pairs U.S. USD real returns with the equal-weighted average of the other 15 countries from that *same* calendar year—so global crashes (1929, WWII, 1970s stagflation, 2008) and inflation waves hit together.
2. **Circular 5-Year Block-Bootstrap (`generateMarketSequences`):** Sampling single years destroys multi-year bear-market persistence, while non-circular 5-year windows under-sample boundary years—if it weren't circular, the first 4 years (`1871–1874`) and last 4 years (`2017–2020`) would belong to fewer windows and be chosen less often. Wrapping blocks circularly weights every year equally (`1/N`) while preserving 5-year market regimes.
3. **Paired Timeline Caching (`evaluatePortfoliosFromCache`):** Both Your Mix and the TDF glidepath run on the *exact same* cached `Uint16Array` sequences (5k / 10k / 25k trials), removing sampling noise and allowing instant re-evaluation when inputs change.
4. **Target-Date Fund Modeling (`getTdfWeights` & `calcTdfReturn`):** Glides from `90/10/0` (25+ yrs out) to `50/50/0` at retirement, then to `30/53/17` over 7 years. Equity is 60% U.S. / 40% Int'l, while fixed income uses **100% U.S. Bonds and T-Bills** to match hedged TDF practice and avoid foreign wartime defaults (U.S. bonds outperformed international bonds in this dataset).
5. **Social Security Formula (`js/socialSecurity.js`):** Averages your top 35 working years (`420` months), capped at **$184,500/yr** (`$15,375/mo`), then applies the 2026 progressive monthly PIA bend points (`90%` of the first `$1,286/mo`, `32%` up to `$7,749/mo`, and `15%` above that). Because replacement rates fall sharply at higher incomes, it acts as a **regressive system in percentage-return terms: the more you earn and put in, the smaller percentage you get back out**. Includes claiming-age adjustments (ages `62–70`) and an optional **22% post-2032 trust-fund cut**.
6. **Research-Driven Guardrails & Buffers (`js/bondTentOptimizer.js` & `research/`):**
   - **Asymmetric Spending Trims:** *Bad Market Years* trims (`-10%` default) trigger only if returns are negative *and* the balance is at or below the starting retirement nest egg—avoiding unnecessary cuts after years of growth.
   - **Dynamic Bond-Tent Findings:** Our 200k-trial sweep found a small edge for a temporary `22%` U.S. bond cushion decaying `-3%/yr` to `0%` at Age 73 (+0.63% survival), reinforcing why modest 10%–30% cash/bond buffers and spending flexibility beat permanent 50%–70% bond glidepaths.

---

## References

- **Historical Data:** Jordà, Ò., Knoll, K., Kuvshinov, D., Schularick, M., & Taylor, A. M. (2019), *The Rate of Return on Everything, 1870–2015* — Jordà-Schularick-Taylor Macrohistory Database (Release 6, 1871–2020).
<<<<<<< HEAD
- **Research Inspiration:** Anarkulova, A., Cederburg, S., & O'Doherty, M. S. (2025), *Beyond the Status Quo: A Critical Assessment of Lifecycle Investment Advice*.
=======
- **Research Inspiration:** Anarkulova, A., Cederburg, S., & O'Doherty, M. S. (2025), *Beyond the Status Quo: A Critical Assessment of Lifecycle Investment Advice*.
>>>>>>> 9442cb996e7bd87d65e1332cea13f0b65caecba7
