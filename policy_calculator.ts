// =============================================================================
// CARE COST PROJECTION TYPES
// =============================================================================

interface LTCPolicyMetrics {
  totalOOP(careMonths: any): { worst: number; best: number };
  readonly worstCaseLTCPool: number;
  readonly bestCaseLTCPool: number;
  readonly maximumMonthlyPayout: number;
  readonly valueIfNeverUsed: number;
}

class Policy {
  name: any;
  tags: string[] = [];

  constructor() {
    if (this.constructor === Policy) {
      throw new Error("Cannot instantiate abstract class Policy.");
    }
  }

  /**
   * Returns the amount this policy covers for the given care month.
   * Must be called in order (month 1, then 2, etc.) as internal state accumulates.
   *
   * @param careMonth  1-indexed month within the care period
   * @param actualCost Inflation-adjusted care cost for that month
   */
  getBenefitForMonth(careMonth, actualCost) {
    throw new Error("Method 'getBenefitForMonth()' must be implemented.");
  }

  /** Reset all internal state so the policy can be re-run (e.g. for scenarios). */
  reset() {
    throw new Error("Method 'reset()' must be implemented.");
  }

  /** Returns true when the policy's benefit pool is fully depleted. */
  isExhausted() {
    throw new Error("Method 'isExhausted()' must be implemented.");
  }
}

class ForeCarePolicy extends Policy implements LTCPolicyMetrics {
  readonly name;
  private readonly terms;
  private readonly yearsUntilCareStart;
  private readonly rateSchedule;

  // Computed at construction from the chosen rate schedule
  readonly contractValueAtClaimStart;
  readonly monthlyBenefit;
  readonly totalRiderChargesPaidBeforeClaim;

  // Mutable claim state (reset by reset())
  private acceleratedMonthsRemaining;
  private extendedMonthsRemaining;

  constructor(
    name,
    terms,
    yearsUntilCareStart,
    rateScheduleKey = "guaranteed",
  ) {
    super();
    this.name = name;
    this.terms = terms;
    this.yearsUntilCareStart = yearsUntilCareStart;
    this.rateSchedule =
      rateScheduleKey === "guaranteed"
        ? terms.guaranteedRates
        : terms.nonGuaranteedRates;

    const { cv, totalRiderCharges } = this.computeContractValueAtClaimStart();
    this.contractValueAtClaimStart = cv;
    this.totalRiderChargesPaidBeforeClaim = totalRiderCharges;
    this.monthlyBenefit = cv / terms.acceleratedBenefitMonths;

    if (cv <= 0) {
      console.warn(
        `[ForeCare WARNING] Contract value reached zero before care start under ` +
          `"${rateScheduleKey}" rates. LTC benefit will be $0.`,
      );
    }

    this.acceleratedMonthsRemaining = terms.acceleratedBenefitMonths;
    this.extendedMonthsRemaining = terms.extendedBenefitMonths;
  }

  /**
   * Runs month-by-month contract value growth from purchase through care start.
   * Each month: apply interest, then deduct rider charge.
   */
  private computeCV(schedule) {
    let cv = this.terms.singlePremium;
    let totalRiderCharges = 0;
    const totalMonths = Math.round(this.yearsUntilCareStart * 12);

    for (let m = 1; m <= totalMonths; m++) {
      const policyYear = Math.ceil(m / 12);
      const annualRate = this.getRateForYear(schedule, policyYear);
      const monthlyRate = Math.pow(1 + annualRate, 1 / 12) - 1;

      cv = cv * (1 + monthlyRate); // interest accrues first
      const riderCharge = cv * this.terms.monthlyRiderChargePerDollar;
      cv = Math.max(0, cv - riderCharge);
      totalRiderCharges += riderCharge;
    }

    return { cv, totalRiderCharges };
  }

  private computeContractValueAtClaimStart() {
    return this.computeCV(this.rateSchedule);
  }

  private getRateForYear(schedule, policyYear) {
    for (const tier of schedule) {
      if (policyYear <= tier.throughYear) return tier.annualRate;
    }
    return schedule[schedule.length - 1].annualRate;
  }

  private computeOOPWithMonthlyBenefit(careMonths, monthlyBenefit) {
    let accelRemaining = this.terms.acceleratedBenefitMonths;
    let extRemaining = this.terms.extendedBenefitMonths;
    let oop = 0;
    for (const { actualCost } of careMonths) {
      let benefit = 0;
      if (accelRemaining > 0) {
        accelRemaining--;
        benefit = monthlyBenefit;
      } else if (extRemaining > 0) {
        extRemaining--;
        benefit = monthlyBenefit;
      }
      oop += actualCost - Math.min(benefit, actualCost);
    }
    return oop;
  }

  totalOOP(careMonths) {
    const worstCV = this.computeCV(this.terms.guaranteedRates).cv;
    const bestCV = this.computeCV(this.terms.nonGuaranteedRates).cv;
    return {
      worst: this.computeOOPWithMonthlyBenefit(
        careMonths,
        worstCV / this.terms.acceleratedBenefitMonths,
      ),
      best: this.computeOOPWithMonthlyBenefit(
        careMonths,
        bestCV / this.terms.acceleratedBenefitMonths,
      ),
    };
  }

  get worstCaseLTCPool() {
    return (
      this.computeCV(this.terms.guaranteedRates).cv *
      this.terms.ltcBenefitMultiplier
    );
  }

  get bestCaseLTCPool() {
    return (
      this.computeCV(this.terms.nonGuaranteedRates).cv *
      this.terms.ltcBenefitMultiplier
    );
  }

  get maximumMonthlyPayout() {
    return this.monthlyBenefit;
  }

  get valueIfNeverUsed() {
    return this.contractValueAtClaimStart;
  }

  getBenefitForMonth(_careMonth, actualCost) {
    if (this.contractValueAtClaimStart <= 0) return 0;

    let benefitAvailable = 0;
    if (this.acceleratedMonthsRemaining > 0) {
      this.acceleratedMonthsRemaining--;
      benefitAvailable = this.monthlyBenefit;
    } else if (this.extendedMonthsRemaining > 0) {
      this.extendedMonthsRemaining--;
      benefitAvailable = this.monthlyBenefit;
    }
    // Policy covers up to monthly benefit, but never more than actual cost
    return Math.min(benefitAvailable, actualCost);
  }

  get benefitMonthsUsed() {
    return (
      this.terms.acceleratedBenefitMonths -
      this.acceleratedMonthsRemaining +
      (this.terms.extendedBenefitMonths - this.extendedMonthsRemaining)
    );
  }

  reset() {
    this.acceleratedMonthsRemaining = this.terms.acceleratedBenefitMonths;
    this.extendedMonthsRemaining = this.terms.extendedBenefitMonths;
  }

  isExhausted() {
    return (
      this.acceleratedMonthsRemaining === 0 &&
      this.extendedMonthsRemaining === 0
    );
  }

  get singlePremium() {
    return this.terms.singlePremium;
  }

  get totalBenefitMonths() {
    return (
      this.terms.acceleratedBenefitMonths + this.terms.extendedBenefitMonths
    );
  }
}

// =============================================================================
// NYL POLICY
// =============================================================================

/**
 * NYL My Care Standalone LTC Insurance (traditional reimbursement policy).
 *
 * Mechanics:
 * - Ongoing monthly premium paid until claim (included in ROI, not in benefit calc).
 * - Dollar deductible: client pays the first $dollarDeductible of care costs
 *   before any policy benefit is paid. This is distinct from a time-based
 *   elimination period — the deductible accumulates from actual care incurred.
 * - Once deductible is met, policy pays coinsuranceRate (80%) of eligible costs,
 *   capped at maximumMonthlyBenefit ($5,000).
 * - Total policy payouts are capped at lifetimeMaximumBenefit ($175,000).
 *
 * Assumptions:
 * 1. Dollar deductible accumulates from actual care costs month by month.
 *    In a crossover month (deductible exhausted mid-month), the remaining
 *    eligible cost in that same month qualifies for coverage.
 * 2. Coinsurance (80%) is applied to eligible cost first; then the $5,000
 *    monthly cap is applied to that result.
 * 3. No inflation protection: $5,000 monthly max and $175,000 lifetime max
 *    are fixed nominal dollar amounts (CPI-U Purchase Options not exercised).
 * 4. Benefit covers actual care costs up to the monthly cap; unused capacity
 *    does not carry over.
 */
class NYLPolicy extends Policy implements LTCPolicyMetrics {
  readonly name;
  private readonly terms;
  private readonly yearsUntilCareStart;

  // Mutable claim state
  private deductibleRemaining;
  private lifetimeBenefitRemaining;

  constructor(name, terms, yearsUntilCareStart) {
    super();
    this.name = name;
    this.terms = terms;
    this.yearsUntilCareStart = yearsUntilCareStart;
    this.deductibleRemaining = terms.dollarDeductible;
    this.lifetimeBenefitRemaining = terms.lifetimeMaximumBenefit;
  }

  calculateMonth(actualCost) {
    // Step 1: apply dollar deductible
    const deductApplied = Math.min(actualCost, this.deductibleRemaining);
    this.deductibleRemaining -= deductApplied;
    const eligibleCost = actualCost - deductApplied;

    if (eligibleCost <= 0) return 0;

    // Step 2: coinsurance — policy pays coinsuranceRate of eligible cost
    const rawBenefit = eligibleCost * this.terms.coinsuranceRate;

    // Step 3: apply monthly cap
    const capped = Math.min(rawBenefit, this.terms.maximumMonthlyBenefit);

    // Step 4: apply lifetime maximum
    const benefit = Math.min(capped, this.lifetimeBenefitRemaining);
    this.lifetimeBenefitRemaining -= benefit;

    return benefit;
  }

  getBenefitForMonth(_careMonth, actualCost) {
    return this.calculateMonth(actualCost);
  }

  reset() {
    this.deductibleRemaining = this.terms.dollarDeductible;
    this.lifetimeBenefitRemaining = this.terms.lifetimeMaximumBenefit;
  }

  isExhausted() {
    return this.lifetimeBenefitRemaining === 0;
  }

  get monthlyPremium() {
    return this.terms.monthlyPremium;
  }

  get lifetimeMaximumBenefit() {
    return this.terms.lifetimeMaximumBenefit;
  }

  get remainingLifetimeBenefit() {
    return this.lifetimeBenefitRemaining;
  }

  get maximumMonthlyBenefit() {
    return this.terms.maximumMonthlyBenefit;
  }

  private computeOOP(
    careMonths,
    baseMonthlyCap,
    lifetimeMax,
    annualCapGrowth = 0,
  ) {
    let deductible = this.terms.dollarDeductible;
    let lifetimeRemaining = lifetimeMax;
    let oop = 0;
    for (let i = 0; i < careMonths.length; i++) {
      const { actualCost } = careMonths[i];
      const monthlyBenefitCap =
        baseMonthlyCap * Math.pow(1 + annualCapGrowth, i / 12);
      const deductApplied = Math.min(actualCost, deductible);
      deductible -= deductApplied;
      const eligibleCost = actualCost - deductApplied;
      const rawBenefit = eligibleCost * this.terms.coinsuranceRate;
      const capped = Math.min(rawBenefit, monthlyBenefitCap);
      const benefit = Math.min(capped, lifetimeRemaining);
      lifetimeRemaining -= benefit;
      oop += actualCost - benefit;
    }
    return oop;
  }

  totalOOP(careMonths) {
    const totalYears = this.terms.yearsElapsed + this.yearsUntilCareStart;
    const inflationFactor = Math.pow(
      1 + this.terms.inflationRiderRate,
      totalYears,
    );
    return {
      worst: this.computeOOP(
        careMonths,
        this.terms.maximumMonthlyBenefit,
        this.terms.lifetimeMaximumBenefit,
      ),
      best: this.computeOOP(
        careMonths,
        this.terms.maximumMonthlyBenefit * inflationFactor,
        this.terms.lifetimeMaximumBenefit * inflationFactor,
        this.terms.inflationRiderRate,
      ),
    };
  }

  get worstCaseLTCPool() {
    return this.terms.lifetimeMaximumBenefit;
  }

  get bestCaseLTCPool() {
    const totalYears = this.terms.yearsElapsed + this.yearsUntilCareStart;
    return (
      this.terms.lifetimeMaximumBenefit *
      Math.pow(1 + this.terms.inflationRiderRate, totalYears)
    );
  }

  get maximumMonthlyPayout() {
    return this.terms.maximumMonthlyBenefit;
  }

  get valueIfNeverUsed() {
    return 0;
  }
}

// =============================================================================
// CLIENT PROFILE
// =============================================================================

class ClientProfile {
  private input;

  constructor(input) {
    this.input = input;
  }

  private yearsUntilCareStart() {
    return this.input.predictedCareStartAge - this.input.currentAge;
  }

  private inflationMultiplier(extraMonths = 0) {
    const years = this.yearsUntilCareStart() + extraMonths / 12;
    return Math.pow(1 + this.input.annualHealthcareInflation, years);
  }

  private inflatedMonthlyCost(baseCost, careMonth) {
    return baseCost * this.inflationMultiplier(careMonth);
  }

  /** Returns the inflation-adjusted cost for every month of the care trajectory. */
  getCareMonths() {
    const months = [];
    let monthIndex = 0;
    for (const phase of this.input.careTrajectory) {
      for (let m = 0; m < phase.durationMonths; m++) {
        monthIndex++;
        months.push({
          careMonth: monthIndex,
          phase: phase.name,
          careEnvironment: phase.careEnvironment,
          actualCost: this.inflatedMonthlyCost(
            phase.monthlyBaseCost,
            monthIndex,
          ),
        });
      }
    }
    return months;
  }

  get yearsUntilCare() {
    return this.yearsUntilCareStart();
  }

  get careStartAge() {
    return this.input.predictedCareStartAge;
  }

  get currentAge() {
    return this.input.currentAge;
  }

  private fmt(n) {
    return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  printCareCostsOverTime(policies = []) {
    const { currentAge, predictedCareStartAge, annualHealthcareInflation } =
      this.input;
    const years = this.yearsUntilCareStart();
    const multiplier = this.inflationMultiplier();
    const COL = 14;
    const W = 72 + policies.length * (COL + 1);

    console.log("=".repeat(W));
    console.log("CLIENT CARE COST PROJECTION");
    console.log("=".repeat(W));
    console.log(`Current age:          ${currentAge}`);
    console.log(
      `Care start age:       ${predictedCareStartAge} (${years} years from now)`,
    );
    console.log(
      `Healthcare inflation: ${(annualHealthcareInflation * 100).toFixed(1)}%/yr`,
    );
    console.log(
      `Inflation multiplier: ${multiplier.toFixed(4)}x over ${years} years`,
    );
    console.log();

    // Phase summaries
    console.log("PHASE SUMMARY (costs in future dollars at care start)");
    console.log("-".repeat(72));
    console.log(
      `${"Phase".padEnd(16)} ${"Environment".padEnd(18)} ${"Mo.Cost (today)".padStart(16)} ${"Mo.Cost (future)".padStart(17)}`,
    );
    console.log("-".repeat(72));

    let phaseStartMonth = 0;
    for (const phase of this.input.careTrajectory) {
      const futureMonthly = this.inflatedMonthlyCost(
        phase.monthlyBaseCost,
        phaseStartMonth,
      );
      console.log(
        `${phase.name.padEnd(16)} ${phase.careEnvironment.padEnd(18)} ${this.fmt(phase.monthlyBaseCost).padStart(16)} ${this.fmt(futureMonthly).padStart(17)}`,
      );
      phaseStartMonth += phase.durationMonths;
    }
    console.log();

    // Reset policies before iterating
    for (const policy of policies) policy.reset();

    // Month-by-month table
    console.log("MONTH-BY-MONTH BREAKDOWN");
    console.log("-".repeat(W));
    let header = `${"Month".padStart(5)}  ${"Age".padStart(5)}  ${"Phase".padEnd(16)} ${"Monthly Cost".padStart(14)} ${"Cumulative".padStart(14)}`;
    for (const policy of policies) header += ` ${policy.name.padStart(COL)}`;
    console.log(header);
    console.log("-".repeat(W));

    let cumulative = 0;
    for (const { careMonth, phase, actualCost } of this.getCareMonths()) {
      cumulative += actualCost;
      const ageAtMonth = predictedCareStartAge + (careMonth - 1) / 12;
      let row = `${String(careMonth).padStart(5)}  ${ageAtMonth.toFixed(1).padStart(5)}  ${phase.padEnd(16)} ${this.fmt(actualCost).padStart(14)} ${this.fmt(cumulative).padStart(14)}`;
      for (const policy of policies) {
        const benefit = policy.getBenefitForMonth(careMonth, actualCost);
        row += ` ${this.fmt(benefit).padStart(COL)}`;
      }
      console.log(row);
    }

    console.log("-".repeat(W));
    console.log(
      `Total projected care cost: ${this.fmt(cumulative).padStart(14)}`,
    );
    console.log("=".repeat(W));
  }
}

// =============================================================================
// COVERAGE PROJECTION
// =============================================================================

function runCoverageProjection(policy, careMonths) {
  policy.reset();
  const monthly = [];
  let cumulativeCovered = 0;
  let cumulativeOOP = 0;
  let benefitExhaustedAtMonth = null;

  for (const { careMonth, phase, actualCost } of careMonths) {
    const covered = policy.getBenefitForMonth(careMonth, actualCost);
    const oop = actualCost - covered;
    cumulativeCovered += covered;
    cumulativeOOP += oop;

    // Flag the first month the policy's benefit pool is fully depleted
    if (benefitExhaustedAtMonth === null && policy.isExhausted()) {
      benefitExhaustedAtMonth = careMonth;
    }

    monthly.push({
      careMonth,
      phase,
      actualCost,
      covered,
      oop,
      cumulativeCovered,
      cumulativeOOP,
    });
  }

  const totalCareCost = monthly.reduce((s, m) => s + m.actualCost, 0);
  return {
    policyName: policy.name,
    monthly,
    totalCovered: cumulativeCovered,
    totalOOP: cumulativeOOP,
    totalCareCost,
    coveragePct: totalCareCost > 0 ? cumulativeCovered / totalCareCost : 0,
    benefitExhaustedAtMonth,
  };
}

// =============================================================================
// OUTPUT FUNCTIONS
// =============================================================================

function fmt(n) {
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function pct(n) {
  return `${(n * 100).toFixed(1)}%`;
}

function printCoverageTable(result) {
  const W = 88;
  console.log("=".repeat(W));
  console.log(`COVERAGE TABLE — ${result.policyName}`);
  console.log("=".repeat(W));
  console.log(
    `${"Mo".padStart(3)}  ${"Phase".padEnd(14)} ${"Actual Cost".padStart(13)} ${"Covered".padStart(12)} ${"Client OOP".padStart(12)} ${"Cum. Covered".padStart(14)} ${"Cum. OOP".padStart(12)}`,
  );
  console.log("-".repeat(W));
  for (const m of result.monthly) {
    console.log(
      `${String(m.careMonth).padStart(3)}  ${m.phase.padEnd(14)} ${fmt(m.actualCost).padStart(13)} ${fmt(m.covered).padStart(12)} ${fmt(m.oop).padStart(12)} ${fmt(m.cumulativeCovered).padStart(14)} ${fmt(m.cumulativeOOP).padStart(12)}`,
    );
  }
  console.log("-".repeat(W));
  console.log(
    `${"TOTAL".padEnd(18)} ${fmt(result.totalCareCost).padStart(13)} ${fmt(result.totalCovered).padStart(12)} ${fmt(result.totalOOP).padStart(12)}  Coverage: ${pct(result.coveragePct)}`,
  );
  if (result.benefitExhaustedAtMonth !== null) {
    console.log(
      `⚠  Benefits ran short starting at care month ${result.benefitExhaustedAtMonth}`,
    );
  } else {
    console.log(`✓  Policy benefits covered the full care period`);
  }
  console.log("=".repeat(W));
  console.log();
}

function printForeCareContractGrowth(terms, yearsUntilCareStart) {
  const W = 76;
  console.log("=".repeat(W));
  console.log("FORECARE CONTRACT VALUE GROWTH (purchase → care start)");
  console.log("=".repeat(W));
  console.log(
    `${"Year".padStart(4)}  ${"Guar. CV".padStart(14)} ${"Non-Guar. CV".padStart(14)} ${"Guar. Rider Chg".padStart(16)} ${"NonGuar. Rider".padStart(15)}`,
  );
  console.log("-".repeat(W));

  // Track both scenarios in lockstep
  let cvG = terms.singlePremium;
  let cvNG = terms.singlePremium;
  let riderG = 0;
  let riderNG = 0;

  function getRate(schedule, year) {
    for (const t of schedule) if (year <= t.throughYear) return t.annualRate;
    return schedule[schedule.length - 1].annualRate;
  }

  for (let year = 1; year <= yearsUntilCareStart; year++) {
    const rateG = getRate(terms.guaranteedRates, year);
    const rateNG = getRate(terms.nonGuaranteedRates, year);
    const mRateG = Math.pow(1 + rateG, 1 / 12) - 1;
    const mRateNG = Math.pow(1 + rateNG, 1 / 12) - 1;

    let annualRiderG = 0;
    let annualRiderNG = 0;
    for (let m = 0; m < 12; m++) {
      cvG = cvG * (1 + mRateG);
      const rcG = cvG * terms.monthlyRiderChargePerDollar;
      cvG = Math.max(0, cvG - rcG);
      annualRiderG += rcG;

      cvNG = cvNG * (1 + mRateNG);
      const rcNG = cvNG * terms.monthlyRiderChargePerDollar;
      cvNG = Math.max(0, cvNG - rcNG);
      annualRiderNG += rcNG;
    }
    riderG += annualRiderG;
    riderNG += annualRiderNG;

    if (year % 5 === 0 || year === 1 || year === yearsUntilCareStart) {
      console.log(
        `${String(year).padStart(4)}  ${fmt(cvG).padStart(14)} ${fmt(cvNG).padStart(14)} ${fmt(annualRiderG).padStart(16)} ${fmt(annualRiderNG).padStart(15)}`,
      );
    }
  }
  console.log("-".repeat(W));
  const monthlyBenefitG = cvG / terms.acceleratedBenefitMonths;
  const monthlyBenefitNG = cvNG / terms.acceleratedBenefitMonths;
  console.log(
    `Contract value at claim start:  Guaranteed ${fmt(cvG)}  /  Non-Guaranteed ${fmt(cvNG)}`,
  );
  console.log(
    `Monthly LTC benefit (CV ÷ 24):  Guaranteed ${fmt(monthlyBenefitG)}  /  Non-Guaranteed ${fmt(monthlyBenefitNG)}`,
  );
  console.log(
    `Total LTC pool (CV × 3):        Guaranteed ${fmt(cvG * 3)}  /  Non-Guaranteed ${fmt(cvNG * 3)}`,
  );
  console.log(
    `Cum. rider charges paid:        Guaranteed ${fmt(riderG)}  /  Non-Guaranteed ${fmt(riderNG)}`,
  );
  console.log("=".repeat(W));
  console.log();
}

function printNYLBenefitProgression(nyl, careMonths) {
  nyl.reset();
  const W = 76;
  console.log("=".repeat(W));
  console.log("NYL MY CARE — LIFETIME BENEFIT PROGRESSION");
  console.log("=".repeat(W));
  console.log(
    `${"Month".padStart(5)}  ${"Phase".padEnd(16)} ${"Care Cost".padStart(13)} ${"Benefit Paid".padStart(13)} ${"Remaining Pool".padStart(15)} ${"Exhausted".padStart(10)}`,
  );
  console.log("-".repeat(W));

  for (const { careMonth, phase, actualCost } of careMonths) {
    const before = nyl.remainingLifetimeBenefit;
    nyl.calculateMonth(actualCost);
    const after = nyl.remainingLifetimeBenefit;
    const paid = before - after;
    console.log(
      `${String(careMonth).padStart(5)}  ${phase.padEnd(16)} ${fmt(actualCost).padStart(13)} ${fmt(paid).padStart(13)} ${fmt(after).padStart(15)} ${(nyl.isExhausted() ? "Yes" : "").padStart(10)}`,
    );
  }

  console.log("=".repeat(W));
  console.log();
}

// =============================================================================
// ROI ANALYSIS
// =============================================================================

function printROISummary(
  fc,
  fcResult,
  nyl,
  nylResult,
  yearsUntilCareStart,
  carePeriodMonths,
) {
  const W = 72;
  const nylPremiumsAtCareStart = nyl.monthlyPremium * yearsUntilCareStart * 12;
  const nylPremiumsTotal =
    nylPremiumsAtCareStart + nyl.monthlyPremium * carePeriodMonths;

  // ForeCare net cost framing: what you "paid" for LTC protection
  // = single premium + rider charges - contract value retained (if no LTC, you keep the annuity)
  const fcNetLTCCost =
    fc.singlePremium +
    fc.totalRiderChargesPaidBeforeClaim -
    fc.contractValueAtClaimStart;

  console.log("=".repeat(W));
  console.log("ROI ANALYSIS");
  console.log("=".repeat(W));

  console.log("\nFORECARE (Guaranteed Rates)");
  console.log("-".repeat(W));
  console.log(`  Single premium paid:            ${fmt(fc.singlePremium)}`);
  console.log(
    `  Contract value at claim start:  ${fmt(fc.contractValueAtClaimStart)}`,
  );
  console.log(
    `  Cum. rider charges (pre-claim): ${fmt(fc.totalRiderChargesPaidBeforeClaim)}`,
  );
  console.log(
    `  Net LTC cost*:                  ${fmt(Math.max(0, fcNetLTCCost))}`,
  );
  console.log(
    `  Total LTC pool (CV × 3):        ${fmt(fc.contractValueAtClaimStart * 3)}`,
  );
  console.log(`  Monthly benefit:                ${fmt(fc.monthlyBenefit)}`);
  console.log(
    `  Total benefits received:        ${fmt(fcResult.totalCovered)}`,
  );
  console.log(
    `  Benefit-to-premium ratio:       ${(fcResult.totalCovered / fc.singlePremium).toFixed(2)}×`,
  );
  console.log(
    `  * Net LTC cost = premium + rider charges − annuity value retained`,
  );

  console.log("\nNYL MY CARE");
  console.log("-".repeat(W));
  console.log(`  Monthly premium:                ${fmt(nyl.monthlyPremium)}`);
  console.log(
    `  Premiums paid by care start:    ${fmt(nylPremiumsAtCareStart)}  (${yearsUntilCareStart} yrs × 12 × ${fmt(nyl.monthlyPremium)})`,
  );
  console.log(`  Premiums paid through care end: ${fmt(nylPremiumsTotal)}`);
  console.log(
    `  Total benefits received:        ${fmt(nylResult.totalCovered)}`,
  );
  console.log(
    `  Benefit-to-premium ratio:       ${(nylResult.totalCovered / nylPremiumsTotal).toFixed(2)}×`,
  );
  console.log(
    `  Lifetime max remaining:         ${fmt(nyl.lifetimeMaximumBenefit - nylResult.totalCovered)}`,
  );

  // Payback month: first month where cumulative benefits >= cumulative premiums
  let paybackMonth = null;
  let cumPremiums = nylPremiumsAtCareStart;
  for (const m of nylResult.monthly) {
    cumPremiums += nyl.monthlyPremium;
    if (m.cumulativeCovered >= cumPremiums) {
      paybackMonth = m.careMonth;
      break;
    }
  }
  console.log(
    `  Payback month (benefits ≥ all premiums paid): ${paybackMonth !== null ? `care month ${paybackMonth}` : "never in this care period"}`,
  );

  console.log("=".repeat(W));
  console.log();
}

// =============================================================================
// POLICY COMPARISON
// =============================================================================

function printPolicyComparison(
  fcResult,
  nylResult,
  fc,
  nyl,
  yearsUntilCareStart,
  carePeriodMonths,
) {
  const W = 72;
  const nylPremiumsTotal =
    nyl.monthlyPremium * yearsUntilCareStart * 12 +
    nyl.monthlyPremium * carePeriodMonths;

  console.log("=".repeat(W));
  console.log("POLICY COMPARISON — BASE CASE");
  console.log("=".repeat(W));
  console.log(
    `${"Metric".padEnd(38)} ${"ForeCare".padStart(14)} ${"NYL My Care".padStart(14)}`,
  );
  console.log("-".repeat(W));

  const rows = [
    [
      "Total care cost",
      fmt(fcResult.totalCareCost),
      fmt(nylResult.totalCareCost),
    ],
    ["Policy covers", fmt(fcResult.totalCovered), fmt(nylResult.totalCovered)],
    [
      "Client out-of-pocket (care costs)",
      fmt(fcResult.totalOOP),
      fmt(nylResult.totalOOP),
    ],
    ["Coverage %", pct(fcResult.coveragePct), pct(nylResult.coveragePct)],
    [
      "Total premiums / cost of policy",
      fmt(fc.singlePremium),
      fmt(nylPremiumsTotal),
    ],
    [
      "Benefits exhausted?",
      fcResult.benefitExhaustedAtMonth !== null
        ? `Month ${fcResult.benefitExhaustedAtMonth}`
        : "No",
      nylResult.benefitExhaustedAtMonth !== null
        ? `Month ${nylResult.benefitExhaustedAtMonth}`
        : "No",
    ],
  ];

  for (const [label, fc_, nyl_] of rows) {
    console.log(`${label.padEnd(38)} ${fc_.padStart(14)} ${nyl_.padStart(14)}`);
  }

  console.log("=".repeat(W));
  console.log();

  // Advisor notes
  console.log("ADVISOR NOTES");
  console.log("-".repeat(W));

  const fcWins = fcResult.totalOOP < nylResult.totalOOP;
  const winner = fcWins ? "ForeCare" : "NYL My Care";
  const loser = fcWins ? "NYL My Care" : "ForeCare";
  console.log(
    `For this client's projected care scenario, ${winner} results in lower`,
  );
  console.log(
    `out-of-pocket care costs (${fmt(Math.min(fcResult.totalOOP, nylResult.totalOOP))} vs. ${fmt(Math.max(fcResult.totalOOP, nylResult.totalOOP))} for ${loser}).`,
  );
  console.log();

  console.log("Key tradeoffs:");
  console.log(
    `  • ForeCare requires $${(fc.singlePremium / 1000).toFixed(0)}K upfront (single premium), but the annuity`,
  );
  console.log(
    `    retains value (${fmt(fc.contractValueAtClaimStart)}) whether or not LTC is ever needed.`,
  );
  console.log(
    `  • NYL My Care requires only ${fmt(nyl.monthlyPremium)}/mo ongoing — lower liquidity impact`,
  );
  console.log(
    `    but premiums are a sunk cost (${fmt(nyl.monthlyPremium * yearsUntilCareStart * 12)} paid before care starts).`,
  );
  console.log(
    `  • NYL's $5,000/month benefit cap becomes a binding constraint in moderate/full`,
  );
  console.log(
    `    care phases where inflated costs significantly exceed $5,000/month.`,
  );
  console.log(
    `    ForeCare's benefit of ${fmt(fc.monthlyBenefit)}/mo also caps — but may be closer`,
  );
  console.log(`    to Phase 1 costs.`);
  console.log();

  console.log("When NYL might be better:");
  console.log(
    `  • Care starts much earlier (less time for ForeCare CV to grow; NYL has paid`,
  );
  console.log(`    fewer premiums).`);
  console.log(
    `  • Care costs remain low (NYL's $5,000 cap is rarely hit; coinsurance advantage holds).`,
  );
  console.log(`  • Client cannot commit $100,000 in a single premium.`);
  console.log();

  console.log("When ForeCare might be better:");
  console.log(
    `  • Care is expensive and prolonged (monthly benefit scales with accumulated CV).`,
  );
  console.log(
    `  • Client values the asset (annuity CV survives if LTC is never needed).`,
  );
  console.log(
    `  • Under non-guaranteed rates, ForeCare's benefit grows substantially`,
  );
  console.log(`    (see contract growth table above).`);
  console.log("-".repeat(W));
  console.log();
}

// =============================================================================
// SCENARIO ANALYSIS
// =============================================================================

function runScenarioAnalysis(baseInput, fcTerms, nylTerms, scenarios) {
  const W = 90;
  console.log("=".repeat(W));
  console.log("SCENARIO ANALYSIS");
  console.log("=".repeat(W));
  console.log(
    `${"Scenario".padEnd(28)} ${"FC OOP".padStart(12)} ${"NYL OOP".padStart(12)} ${"FC Cov%".padStart(8)} ${"NYL Cov%".padStart(8)} ${"Better".padStart(10)} ${"Diff (OOP)".padStart(12)}`,
  );
  console.log("-".repeat(W));

  for (const s of scenarios) {
    const modifiedInput = {
      ...baseInput,
      predictedCareStartAge: s.careStartAge,
      annualHealthcareInflation: s.inflationRate,
      careTrajectory: baseInput.careTrajectory.map((p) => ({
        ...p,
        durationMonths: Math.round(p.durationMonths * s.durationMultiplier),
        monthlyBaseCost: p.monthlyBaseCost * s.costMultiplier,
      })),
    };

    const years = s.careStartAge - baseInput.currentAge;
    const fc = new ForeCarePolicy("ForeCare", fcTerms, years, "guaranteed");
    const nyl = new NYLPolicy("NYL", nylTerms, years);
    const client = new ClientProfile(modifiedInput);
    const careMonths = client.getCareMonths();

    const fcResult = runCoverageProjection(fc, careMonths);
    const nylResult = runCoverageProjection(nyl, careMonths);

    const better =
      fcResult.totalOOP < nylResult.totalOOP
        ? "ForeCare"
        : nylResult.totalOOP < fcResult.totalOOP
          ? "NYL"
          : "Tie";
    const diff = Math.abs(fcResult.totalOOP - nylResult.totalOOP);

    console.log(
      `${s.label.padEnd(28)} ${fmt(fcResult.totalOOP).padStart(12)} ${fmt(nylResult.totalOOP).padStart(12)} ${pct(fcResult.coveragePct).padStart(8)} ${pct(nylResult.coveragePct).padStart(8)} ${better.padStart(10)} ${fmt(diff).padStart(12)}`,
    );
  }
  console.log("=".repeat(W));
  console.log();
}

// =============================================================================
// POLICY CALCULATOR
// =============================================================================

/**
 * Runs and compares one or more policies against a single client's care projection.
 *
 * Usage:
 *   const calc = new PolicyCalculator(client, foreCarePol, nylPol);
 *   calc.run();
 *   calc.printComparison();
 */
class PolicyCalculator {
  private readonly policies;
  private readonly careMonths;
  private results = [];

  constructor(client, ...policies) {
    if (policies.length === 0) throw new Error("Provide at least one policy.");
    this.policies = policies;
    this.careMonths = client.getCareMonths();
  }

  /** Run coverage projection for every policy. Must be called before printing. */
  run() {
    this.results = this.policies.map((p) =>
      runCoverageProjection(p, this.careMonths),
    );
    return this;
  }

  /** Return the CoverageResult for a policy by name, or throw if not found. */
  getResult(policyName) {
    const r = this.results.find((x) => x.policyName === policyName);
    if (!r)
      throw new Error(
        `No result for policy "${policyName}". Call run() first.`,
      );
    return r;
  }

  /** Print individual month-by-month coverage tables for every policy. */
  printAllCoverageTables() {
    this.assertRan();
    for (const r of this.results) printCoverageTable(r);
    return this;
  }

  /**
   * Print a side-by-side summary comparing all policies.
   * Works with any number of policies — columns widen automatically.
   */
  printComparison() {
    this.assertRan();
    const COL = 16;
    const LABEL_W = 36;
    const W = LABEL_W + COL * this.results.length + 2;

    console.log("=".repeat(W));
    console.log("POLICY COMPARISON");
    console.log("=".repeat(W));

    // Header
    let header = "Metric".padEnd(LABEL_W);
    for (const r of this.results) header += r.policyName.padStart(COL);
    console.log(header);
    console.log("-".repeat(W));

    // Rows
    const rows = [
      { label: "Total care cost", value: (r) => fmt(r.totalCareCost) },
      { label: "Policy covers", value: (r) => fmt(r.totalCovered) },
      { label: "Client out-of-pocket", value: (r) => fmt(r.totalOOP) },
      { label: "Coverage %", value: (r) => pct(r.coveragePct) },
      {
        label: "Benefits exhausted?",
        value: (r) =>
          r.benefitExhaustedAtMonth !== null
            ? `Mo ${r.benefitExhaustedAtMonth}`
            : "No",
      },
    ];

    for (const row of rows) {
      let line = row.label.padEnd(LABEL_W);
      for (const r of this.results) line += row.value(r).padStart(COL);
      console.log(line);
    }

    console.log("-".repeat(W));

    // Winner by lowest OOP
    const minOOP = Math.min(...this.results.map((r) => r.totalOOP));
    const winners = this.results.filter((r) => r.totalOOP === minOOP);
    if (winners.length === 1) {
      console.log(
        `Lowest client OOP: ${winners[0].policyName} — ${fmt(minOOP)}`,
      );
    } else {
      console.log(
        `Tie — identical OOP for: ${winners.map((r) => r.policyName).join(", ")}`,
      );
    }

    console.log("=".repeat(W));
    console.log();
    return this;
  }

  printMetrics() {
    const W = 52;
    for (const policy of this.policies) {
      const m = policy as unknown as LTCPolicyMetrics;
      if (!("worstCaseLTCPool" in policy)) continue;
      console.log("=".repeat(W));
      console.log(`LTC METRICS — ${policy.name}`);
      console.log("=".repeat(W));
      const oop = m.totalOOP(this.careMonths);
      console.log(`  Total OOP (worst case):           ${fmt(oop.worst)}`);
      console.log(`  Total OOP (best case):            ${fmt(oop.best)}`);
      console.log(
        `  Worst case LTC pool:              ${fmt(m.worstCaseLTCPool)}`,
      );
      console.log(
        `  Best case LTC pool:               ${fmt(m.bestCaseLTCPool)}`,
      );
      console.log(
        `  Max monthly payout:               ${fmt(m.maximumMonthlyPayout)}`,
      );
      console.log(
        `  Value if never used:              ${fmt(m.valueIfNeverUsed)}`,
      );
      console.log("=".repeat(W));
      console.log();
    }
    return this;
  }

  private assertRan() {
    if (this.results.length === 0)
      throw new Error("Call run() before printing.");
  }
}

// =============================================================================
// POLICY DEFINITIONS (from illustrations)
// =============================================================================

const foreCarePolicyTerms = {
  singlePremium: 100_000,
  ltcBenefitMultiplier: 3,
  acceleratedBenefitMonths: 24,
  extendedBenefitMonths: 48,
  monthlyRiderChargePerDollar: 0.0008,
  guaranteedRates: [
    { throughYear: 1, annualRate: 0.045 },
    { throughYear: 9, annualRate: 0.01 },
    { throughYear: 999, annualRate: 0.001 },
  ],
  nonGuaranteedRates: [{ throughYear: 999, annualRate: 0.045 }],
};

const nylPolicyTerms = {
  monthlyPremium: 167.73,
  lifetimeMaximumBenefit: 175_000,
  maximumMonthlyBenefit: 5_000,
  coinsuranceRate: 0.8,
  dollarDeductible: 15_000,
  inflationRiderRate: 0.03,
  yearsElapsed: 7, // policy issued at age 48; client is currently 55
};

// =============================================================================
// MAIN
// =============================================================================

const clientInput = {
  currentAge: 55,
  predictedCareStartAge: 82,
  annualHealthcareInflation: 0.054,
  currentADLCount: 0,
  careTrajectory: [
    {
      name: "Early Care",
      durationMonths: 16,
      careEnvironment: "Home care",
      monthlyBaseCost: 1998,
    },
    {
      name: "Moderate Care",
      durationMonths: 14,
      careEnvironment: "Assisted living",
      monthlyBaseCost: 7451,
    },
    {
      name: "Full Care",
      durationMonths: 16,
      careEnvironment: "Nursing home",
      monthlyBaseCost: 10889,
    },
  ],
};

const client = new ClientProfile(clientInput);
const careMonths = client.getCareMonths();
const carePeriodMonths = careMonths.length;
const yearsUntilCare = client.yearsUntilCare;

// Instantiate policies
const nyl = new NYLPolicy("NYL My Care", nylPolicyTerms, yearsUntilCare);
nyl.tags = [
  "Tax Benefits",
  "Annual Discount",
  "Dividends",
  "Inflation Protection",
];

// Care cost projection with policy benefit columns
// client.printCareCostsOverTime([nyl]);

const calc = new PolicyCalculator(client, nyl);
calc.run().printComparison().printMetrics();
