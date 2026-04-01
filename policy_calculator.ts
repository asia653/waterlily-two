interface CarePhase {
  name: string;
  durationMonths: number;
  careEnvironment: string;
  monthlyBaseCost: number; // in today's dollars
}

interface ClientInput {
  currentAge: number;
  predictedCareStartAge: number;
  annualHealthcareInflation: number; // decimal, e.g. 0.054
  currentADLCount: number;
  careTrajectory: CarePhase[];
}

class ClientProfile {
  private input: ClientInput;

  constructor(input: ClientInput) {
    this.input = input;
  }

  // +
  private yearsUntilCareStart(): number {
    return this.input.predictedCareStartAge - this.input.currentAge;
  }

  // +
  private inflationMultiplier(extraMonths: number = 0): number {
    const years = this.yearsUntilCareStart() + extraMonths / 12;
    return Math.pow(1 + this.input.annualHealthcareInflation, years);
  }

  // +
  private inflatedMonthlyCost(baseCost: number, careMonth: number): number {
    return baseCost * this.inflationMultiplier(careMonth);
  }

  private fmt(n: number): string {
    return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  printCareCostsOverTime(): void {
    const { currentAge, predictedCareStartAge, annualHealthcareInflation } =
      this.input;
    const years = this.yearsUntilCareStart();
    const multiplier = this.inflationMultiplier();

    console.log("=".repeat(72));
    console.log("CLIENT CARE COST PROJECTION");
    console.log("=".repeat(72));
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

    // Month-by-month table
    console.log("MONTH-BY-MONTH BREAKDOWN");
    console.log("-".repeat(72));
    console.log(
      `${"Month".padStart(5)}  ${"Age".padStart(5)}  ${"Phase".padEnd(16)} ${"Monthly Cost".padStart(14)} ${"Cumulative".padStart(14)}`,
    );
    console.log("-".repeat(72));

    let monthIndex = 0;
    let cumulative = 0;

    for (const phase of this.input.careTrajectory) {
      for (let m = 0; m < phase.durationMonths; m++) {
        const futureMonthly = this.inflatedMonthlyCost(
          phase.monthlyBaseCost,
          monthIndex,
        );
        monthIndex++;
        cumulative += futureMonthly;
        const ageAtMonth = predictedCareStartAge + (monthIndex - 1) / 12;
        console.log(
          `${String(monthIndex).padStart(5)}  ${ageAtMonth.toFixed(1).padStart(5)}  ${phase.name.padEnd(16)} ${this.fmt(futureMonthly).padStart(14)} ${this.fmt(cumulative).padStart(14)}`,
        );
      }
    }

    console.log("-".repeat(72));
    console.log(
      `Total projected care cost: ${this.fmt(cumulative).padStart(14)}`,
    );
    console.log("=".repeat(72));
  }
}

// --- Sample usage with the client from the task ---

const client = new ClientProfile({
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
});

client.printCareCostsOverTime();
