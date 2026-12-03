// 2026 Statutory Social Security Constants
export const SSA_2026 = {
  taxableMax: 184500,
  bendPoint1: 1286,
  bendPoint2: 7749,
  trustFundSolventRatio: 0.78, // 2026 Trustees projection (~22% cut post-2032)
};

/**
 * Calculates annual Social Security payout in today's inflation-adjusted dollars.
 */
export function calculateAnnualSS({
  annualIncome,
  yearsWorked,
  claimAge = 67,
  applyTrustFundCut = false,
}) {
  const cappedIncome = Math.min(annualIncome, SSA_2026.taxableMax);
  // Top 35 years of earnings divided by 420 months
  const effectiveYears = Math.min(Math.max(yearsWorked, 0), 35);
  const aime = Math.floor((cappedIncome * effectiveYears) / 420);

  // Bend-point PIA formula (at Full Retirement Age 67)
  const tier1 = 0.90 * Math.min(aime, SSA_2026.bendPoint1);
  const tier2 =
    0.32 *
    Math.max(0, Math.min(aime, SSA_2026.bendPoint2) - SSA_2026.bendPoint1);
  const tier3 = 0.15 * Math.max(0, aime - SSA_2026.bendPoint2);

  const piaMonthly = Math.floor((tier1 + tier2 + tier3) * 10) / 10;

  // Claiming age adjustment relative to FRA 67
  const monthsDiff = (claimAge - 67) * 12;
  let multiplier = 1.0;

  if (monthsDiff < 0) {
    const earlyMonths = Math.abs(monthsDiff);
    const first36 = Math.min(earlyMonths, 36);
    const beyond36 = Math.max(0, earlyMonths - 36);
    multiplier = 1 - first36 * (5 / 900) - beyond36 * (5 / 1200);
  } else if (monthsDiff > 0) {
    // Delayed retirement credits: 8% per year (2/3% per month) up to age 70
    multiplier = 1 + monthsDiff * (2 / 300);
  }

  let annualBenefit = piaMonthly * 12 * multiplier;
  if (applyTrustFundCut) {
    annualBenefit *= SSA_2026.trustFundSolventRatio;
  }

  return annualBenefit;
}