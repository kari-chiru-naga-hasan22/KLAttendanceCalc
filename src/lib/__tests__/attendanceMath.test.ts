import { describe, expect, it } from "vitest";
import {
  buildFlipAllOverrides,
  ceilKlPercentage,
  computeSubjectSimulation,
  computeUpcomingSlotSkipImpact,
  getComponentKey,
  getComponentWeight,
  type RawSubject,
} from "../attendanceMath";

describe("KL Attendance & TCBR Simulator Math", () => {
  it("applies exact L=100, T=100, P=50, S=25 weights and Math.ceil floating-point guard", () => {
    expect(getComponentWeight("L")).toBe(100);
    expect(getComponentWeight("T")).toBe(100);
    expect(getComponentWeight("P")).toBe(50);
    expect(getComponentWeight("S")).toBe(25);

    expect(ceilKlPercentage(85.0)).toBe(85);
    expect(ceilKlPercentage(84.01)).toBe(85);
    expect(ceilKlPercentage(84.0000001)).toBe(84);
  });

  it("deducts TCBR from Conducted only when Fr Date is Y, updating component % and total subject %", () => {
    const subj: RawSubject = {
      course_code: "24EC3112",
      course_name: "DISCRETE TIME SIGNAL PROCESSING",
      components: [
        {
          ltps: "L",
          section: "S-52",
          attended: 25,
          conducted: 30,
          absent: 5,
          tcbr: 2,
          fr_date: "N",
          portal_pct: 84,
        },
        {
          ltps: "P",
          section: "S-52",
          attended: 10,
          conducted: 12,
          absent: 2,
          tcbr: 0,
          fr_date: "N",
          portal_pct: 84,
        },
      ],
    };

    // Baseline: L = 25/30 (83.33% -> 84%), P = 10/12 (83.33% -> 84%)
    // Subject: (25*100 + 10*50) / (30*100 + 12*50) = 3000 / 3600 = 83.33% -> 84%
    const base = computeSubjectSimulation(subj, {});
    expect(base.officialSubjectCeilPct).toBe(84);
    expect(base.components[0].officialCompCeilPct).toBe(84);

    // Flip L Fr Date N -> Y: L effective conducted = 30 - 2 = 28 (attended stays 25!)
    // L: 25/28 = 89.29% -> 90% (+6%)
    // Subject: 3000 / (28*100 + 12*50) = 3000 / 3400 = 88.24% -> 89% (+5%)
    const keyL = getComponentKey("24EC3112", "L", 0);
    const sim = computeSubjectSimulation(subj, { [keyL]: "Y" });
    expect(sim.components[0].simEffectiveConducted).toBe(28);
    expect(sim.components[0].attended).toBe(25);
    expect(sim.components[0].simCompCeilPct).toBe(90);
    expect(sim.components[0].compDeltaPct).toBe(6);
    expect(sim.simSubjectCeilPct).toBe(89);
    expect(sim.subjectDeltaPct).toBe(5);
    expect(sim.overrideCount).toBe(1);
  });

  it("supports Flip All N -> Y and Reset to Official ERP cleanly", () => {
    const subj: RawSubject = {
      course_code: "24SC2006",
      course_name: "OOP",
      components: [
        { ltps: "L", section: "S1", attended: 20, conducted: 25, absent: 5, tcbr: 2, fr_date: "N", portal_pct: 80 },
        { ltps: "P", section: "S1", attended: 10, conducted: 12, absent: 2, tcbr: 0, fr_date: "N", portal_pct: 84 },
      ],
    };

    const allOverrides = buildFlipAllOverrides([subj]);
    expect(Object.keys(allOverrides)).toHaveLength(1);
    const flipped = computeSubjectSimulation(subj, allOverrides);
    expect(flipped.overrideCount).toBe(1);
    expect(flipped.simSubjectCeilPct).toBeGreaterThan(flipped.officialSubjectCeilPct);

    const reset = computeSubjectSimulation(subj, {});
    expect(reset.overrideCount).toBe(0);
    expect(reset.simSubjectCeilPct).toBe(reset.officialSubjectCeilPct);
  });

  it("computes upcoming slot skip impact respecting Fr Date overrides and Safe/Condoned/Must Attend thresholds", () => {
    const subj: RawSubject = {
      course_code: "24EC3112",
      course_name: "DSP",
      components: [
        { ltps: "L", section: "S-52", attended: 25, conducted: 30, absent: 5, tcbr: 2, fr_date: "N", portal_pct: 84 },
      ],
    };

    // Official (Fr Date = N): 25/30 -> 84%. Skipping 1 L drops to 25/31 = 80.64% -> 81% (Condoned)
    const officialMetrics = computeSubjectSimulation(subj, {});
    const skipOfficial = computeUpcomingSlotSkipImpact(officialMetrics, "L", 1);
    expect(skipOfficial.currentPct).toBe(84);
    expect(skipOfficial.afterSkipPct).toBe(81);
    expect(skipOfficial.verdict).toBe("condoned");

    // Simulated (Fr Date = Y): 25/28 -> 90%. Skipping 1 L drops to 25/29 = 86.21% -> 87% (Safe to Skip)
    const keyL = getComponentKey("24EC3112", "L", 0);
    const simMetrics = computeSubjectSimulation(subj, { [keyL]: "Y" });
    const skipSim = computeUpcomingSlotSkipImpact(simMetrics, "L", 1);
    expect(skipSim.currentPct).toBe(90);
    expect(skipSim.afterSkipPct).toBe(87);
    expect(skipSim.verdict).toBe("safe");

    // Skipping 6 L from official (25/36 = 69.44% -> 70%) triggers Must Attend (<75%)
    const skipMany = computeUpcomingSlotSkipImpact(officialMetrics, "L", 6);
    expect(skipMany.afterSkipPct).toBe(70);
    expect(skipMany.verdict).toBe("must_attend");
  });

  it("preserves raw official conducted (26, 22, 33) when Fr Date is Y and recalculates Y <-> N accurately", () => {
    const subj24EC2229F: RawSubject = {
      course_code: "24EC2229F",
      course_name: "EMBEDDED SYSTEMS",
      components: [
        { ltps: "L", section: "S-12", attended: 20, conducted: 26, absent: 0, tcbr: 6, fr_date: "Y", portal_pct: 100 },
        { ltps: "P", section: "S-12", attended: 16, conducted: 22, absent: 0, tcbr: 6, fr_date: "Y", portal_pct: 100 },
      ],
    };

    const official = computeSubjectSimulation(subj24EC2229F, {});
    expect(official.components[0].conducted).toBe(26);
    expect(official.components[0].officialEffectiveConducted).toBe(20);
    expect(official.components[0].officialCompCeilPct).toBe(100);
    expect(official.components[1].conducted).toBe(22);
    expect(official.components[1].officialEffectiveConducted).toBe(16);
    expect(official.components[1].officialCompCeilPct).toBe(100);

    // Toggle L from Y -> N: effective conducted = 26, raw conducted stays 26, 20/26 = 76.92% -> 77%
    const keyL = getComponentKey("24EC2229F", "L", 0);
    const toggled = computeSubjectSimulation(subj24EC2229F, { [keyL]: "N" });
    expect(toggled.components[0].conducted).toBe(26);
    expect(toggled.components[0].simEffectiveConducted).toBe(26);
    expect(toggled.components[0].simCompCeilPct).toBe(77);
    expect(toggled.components[0].compDeltaPct).toBe(-23);

    const subj24EC3112: RawSubject = {
      course_code: "24EC3112",
      course_name: "DISCRETE TIME SIGNAL PROCESSING",
      components: [
        { ltps: "L", section: "S-52", attended: 21, conducted: 33, absent: 3, tcbr: 9, fr_date: "Y", portal_pct: 88 },
      ],
    };
    const dsp = computeSubjectSimulation(subj24EC3112, {});
    expect(dsp.components[0].conducted).toBe(33);
    expect(dsp.components[0].officialEffectiveConducted).toBe(24);
    expect(dsp.components[0].officialCompCeilPct).toBe(88);
  });
});
