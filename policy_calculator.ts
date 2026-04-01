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
   * @param actualCost Inflation-adjusted care cost for that month
   */
  getBenefitForMonth(actualCost) {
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

class ForeCarePolicy extends Policy {
  readonly name;
  private readonly terms;
  private readonly client;

  // Computed at construction from guaranteed rate schedule
  readonly contractValueAtClaimStart;
  readonly monthlyBenefit;
  readonly totalRiderChargesPaidBeforeClaim;

  // Mutable claim state (reset by reset())
  private acceleratedMonthsRemaining;
  private extendedMonthsRemaining;
  private remainingPool;

  constructor(name, terms, client) {
    super();
    this.name = name;
    this.terms = terms;
    this.client = client;

    const { cv, totalRiderCharges } = this.computeContractValueAtClaimStart();
    this.contractValueAtClaimStart = cv;
    this.totalRiderChargesPaidBeforeClaim = totalRiderCharges;
    const totalBenefitMonths =
      terms.acceleratedBenefitMonths + terms.extendedBenefitMonths;
    this.monthlyBenefit =
      (cv * terms.ltcBenefitMultiplier) / totalBenefitMonths;

    if (cv <= 0) {
      console.warn(
        `[ForeCare WARNING] Contract value reached zero before care start. LTC benefit will be $0.`,
      );
    }

    this.acceleratedMonthsRemaining = terms.acceleratedBenefitMonths;
    this.extendedMonthsRemaining = terms.extendedBenefitMonths;
    this.remainingPool = cv * terms.ltcBenefitMultiplier;
  }

  /**
   * Runs month-by-month contract value growth from purchase through care start.
   * Each month: apply interest, then deduct rider charge.
   */
  private computeContractValueAtClaimStart() {
    let cv = this.terms.singlePremium;
    let totalRiderCharges = 0;
    const totalMonths = Math.round(this.client.yearsUntilCareStart() * 12);

    for (let m = 1; m <= totalMonths; m++) {
      const policyYear = Math.ceil(m / 12);
      const annualRate = this.getRateForYear(
        this.terms.guaranteedRates,
        policyYear,
      );
      const monthlyRate = Math.pow(1 + annualRate, 1 / 12) - 1;

      const cvPriorMonthEnd = cv;

      // Step 1: apply interest
      cv = cv * (1 + monthlyRate);

      // Step 2: deduct rider charge (cannot reduce CV below prior month-end)
      const riderCharge = cv * this.terms.monthlyRiderChargePerDollar;
      cv = Math.max(cvPriorMonthEnd, cv - riderCharge);
      totalRiderCharges += cvPriorMonthEnd * (1 + monthlyRate) - cv;
    }

    return { cv, totalRiderCharges };
  }

  private getRateForYear(schedule, policyYear) {
    for (const tier of schedule) {
      if (policyYear <= tier.throughYear) return tier.annualRate;
    }
    return schedule[schedule.length - 1].annualRate;
  }

  getBenefitForMonth(actualCost) {
    if (this.remainingPool <= 0) return 0;

    let benefitAvailable = 0;
    if (this.acceleratedMonthsRemaining > 0) {
      this.acceleratedMonthsRemaining--;
      benefitAvailable = this.monthlyBenefit;
    } else if (this.extendedMonthsRemaining > 0) {
      this.extendedMonthsRemaining--;
      benefitAvailable = this.monthlyBenefit;
    }

    // Cap by remaining pool, monthly benefit, and actual cost
    const benefit = Math.min(benefitAvailable, actualCost, this.remainingPool);
    this.remainingPool -= benefit;
    return benefit;
  }

  reset() {
    this.acceleratedMonthsRemaining = this.terms.acceleratedBenefitMonths;
    this.extendedMonthsRemaining = this.terms.extendedBenefitMonths;
    this.remainingPool =
      this.contractValueAtClaimStart * this.terms.ltcBenefitMultiplier;
  }

  isExhausted() {
    return (
      this.remainingPool <= 0 ||
      (this.acceleratedMonthsRemaining === 0 &&
        this.extendedMonthsRemaining === 0)
    );
  }

  /** Returns the remaining benefit pool (call after totalOutOfPocket). */
  getRemainingPool() {
    return this.remainingPool;
  }

  /** Simulate the full care trajectory and return total out-of-pocket cost. */
  totalOutOfPocket() {
    this.reset();
    let oop = 0;
    for (const { actualCost } of this.client.getCareMonths()) {
      const benefit = this.getBenefitForMonth(actualCost);
      oop += actualCost - benefit;
    }
    return oop;
  }
}

class NYLPolicy extends Policy {
  readonly name;
  private readonly terms;
  private readonly client;

  // Mutable claim state
  private deductibleRemaining;
  private lifetimeBenefitRemaining;

  constructor(name, terms, client) {
    super();
    this.name = name;
    this.terms = terms;
    this.client = client;
    this.deductibleRemaining = terms.dollarDeductible;
    this.lifetimeBenefitRemaining = terms.lifetimeMaximumBenefit;
  }

  getBenefitForMonth(actualCost) {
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

  reset() {
    this.deductibleRemaining = this.terms.dollarDeductible;
    this.lifetimeBenefitRemaining = this.terms.lifetimeMaximumBenefit;
  }

  isExhausted() {
    return this.lifetimeBenefitRemaining === 0;
  }

  /** Simulate the full care trajectory and return total out-of-pocket cost. */
  totalOutOfPocket() {
    this.reset();
    let oop = 0;
    for (const { actualCost } of this.client.getCareMonths()) {
      const benefit = this.getBenefitForMonth(actualCost);
      oop += actualCost - benefit;
    }
    return oop;
  }
}

// =============================================================================
// CLIENT PROFILE
// =============================================================================

class ClientProfile {
  private input;
  private readonly careMonthData;

  constructor(input) {
    this.input = input;
    this.careMonthData = this.buildCareMonths();
  }

  yearsUntilCareStart() {
    return this.input.predictedCareStartAge - this.input.currentAge;
  }

  /** Pre-compute inflation-adjusted cost for every month of the care trajectory. */
  private buildCareMonths() {
    const annualInflation = this.input.annualHealthcareInflation;
    const monthlyInflation = Math.pow(1 + annualInflation, 1 / 12) - 1;

    // Step 1: inflate each phase's base cost from today's dollars to care-start dollars
    const careStartMultiplier = Math.pow(
      1 + annualInflation,
      this.yearsUntilCareStart(),
    );

    const months = [];
    let monthIndex = 0;
    for (const phase of this.input.careTrajectory) {
      const costAtCareStart = phase.monthlyBaseCost * careStartMultiplier;

      for (let m = 0; m < phase.durationMonths; m++) {
        monthIndex++;
        // Step 2: each month during care, costs keep rising with monthly inflation
        const actualCost =
          costAtCareStart * Math.pow(1 + monthlyInflation, monthIndex);
        months.push({
          careMonth: monthIndex,
          phase: phase.name,
          careEnvironment: phase.careEnvironment,
          actualCost,
        });
      }
    }
    return months;
  }

  /** Returns the pre-computed inflation-adjusted care months. */
  getCareMonths() {
    return this.careMonthData;
  }

  /** Total inflation-adjusted cost across the entire care trajectory. */
  totalCareCost() {
    return this.careMonthData.reduce((sum, m) => sum + m.actualCost, 0);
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
    const covered = policy.getBenefitForMonth(actualCost);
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

function printDrawdown(client, ...policies) {
  for (const policy of policies) policy.reset();

  const careMonths = client.getCareMonths();
  const COL = 14;
  const policyCols = policies.length * (COL + 1) * 2; // benefit + OOP per policy
  const W = 5 + 2 + 16 + COL + policyCols + 4;

  console.log("=".repeat(W));
  console.log("MONTH-BY-MONTH DRAWDOWN");
  console.log("=".repeat(W));

  // Header
  let header = `${"Mo".padStart(4)}  ${"Phase".padEnd(16)} ${"Care Cost".padStart(COL)}`;
  for (const p of policies) header += `  ${(p.name + " Paid").padStart(COL)} ${"OOP".padStart(COL)}`;
  console.log(header);
  console.log("-".repeat(W));

  const cumOOP = policies.map(() => 0);
  const cumCovered = policies.map(() => 0);

  for (const { careMonth, phase, actualCost } of careMonths) {
    let row = `${String(careMonth).padStart(4)}  ${phase.padEnd(16)} ${fmt(actualCost).padStart(COL)}`;
    for (let i = 0; i < policies.length; i++) {
      const benefit = policies[i].getBenefitForMonth(actualCost);
      const oop = actualCost - benefit;
      cumCovered[i] += benefit;
      cumOOP[i] += oop;
      row += `  ${fmt(benefit).padStart(COL)} ${fmt(oop).padStart(COL)}`;
    }
    console.log(row);
  }

  console.log("-".repeat(W));

  // Totals
  let totalsRow = `${"".padStart(4)}  ${"TOTAL".padEnd(16)} ${fmt(client.totalCareCost()).padStart(COL)}`;
  for (let i = 0; i < policies.length; i++) {
    totalsRow += `  ${fmt(cumCovered[i]).padStart(COL)} ${fmt(cumOOP[i]).padStart(COL)}`;
  }
  console.log(totalsRow);
  console.log("=".repeat(W));
  console.log();
}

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

// Instantiate policies
const foreCare = new ForeCarePolicy("ForeCare", foreCarePolicyTerms, client);
const nyl = new NYLPolicy("NYL My Care", nylPolicyTerms, client);

const calc = new PolicyCalculator(client, foreCare, nyl);
console.log(`Total cost of medical services: ${fmt(client.totalCareCost())}\n`);
// calc.run().printComparison();

console.log(`ForeCare total out-of-pocket:    ${fmt(foreCare.totalOutOfPocket())}`);
console.log(`ForeCare remaining annuity pool:  ${fmt(foreCare.getRemainingPool())}`);
console.log(`NYL My Care total out-of-pocket: ${fmt(nyl.totalOutOfPocket())}`);
console.log();

printDrawdown(client, foreCare, nyl);
