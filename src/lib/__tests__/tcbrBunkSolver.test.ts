import { describe, expect, it } from "vitest";
import {
  computeSubjectSimulation,
  getComponentKey,
  type RawSubject,
} from "../attendanceMath";
import {
  ceiledPctInt,
  computeMaxExtraWeightFor85,
  formatTcbrRequestText,
  isDetentionCeiled,
  isSafeCeiled,
  isTightCeiledMargin,
  solveAdminTcbrRequest,
  sortLtpsCanonical,
} from "../tcbrBunkSolver";

const oopAllN: RawSubject = {
  course_code: "24SC2006",
  course_name: "OBJECT ORIENTED PROGRAMMING",
  components: [
    {
      ltps: "L",
      section: "S-12",
      attended: 29,
      conducted: 38,
      absent: 9,
      tcbr: 7,
      fr_date: "N",
      portal_pct: 77,
    },
    {
      ltps: "P",
      section: "S-12",
      attended: 22,
      conducted: 28,
      absent: 6,
      tcbr: 6,
      fr_date: "N",
      portal_pct: 79,
    },
    {
      ltps: "S",
      section: "S-12",
      attended: 14,
      conducted: 20,
      absent: 6,
      tcbr: 4,
      fr_date: "N",
      portal_pct: 70,
    },
  ],
};

const keyL = getComponentKey("24SC2006", "L", 0);
const keyP = getComponentKey("24SC2006", "P", 1);
const keyS = getComponentKey("24SC2006", "S", 2);

describe("tcbrBunkSolver — exact integer math & boundary precision", () => {
  it("handles 84.00%, 84.01%, 85.00%, 74.00%, and 0/0 without floating-point drift", () => {
    expect(ceiledPctInt(84, 100)).toBe(84);
    expect(isSafeCeiled(84, 100)).toBe(false);
    expect(isTightCeiledMargin(84, 100)).toBe(false);

    expect(ceiledPctInt(8401, 10000)).toBe(85);
    expect(isSafeCeiled(8401, 10000)).toBe(true);
    expect(isTightCeiledMargin(8401, 10000)).toBe(true);

    expect(ceiledPctInt(85, 100)).toBe(85);
    expect(isSafeCeiled(85, 100)).toBe(true);
    expect(isTightCeiledMargin(85, 100)).toBe(false);

    expect(isDetentionCeiled(74, 100)).toBe(true);
    expect(isDetentionCeiled(7401, 10000)).toBe(false);

    expect(ceiledPctInt(0, 0)).toBe(0);
    expect(isSafeCeiled(0, 0)).toBe(false);
    expect(computeMaxExtraWeightFor85(0, 0)).toBe(0);
  });

  it("returns clean empty state when zero classes are conducted", () => {
    const emptySubj: RawSubject = {
      course_code: "24NEW101",
      course_name: "NEW COURSE",
      components: [
        { ltps: "L", section: "S-1", attended: 0, conducted: 0, absent: 0, tcbr: 0, fr_date: "N", portal_pct: 0 },
      ],
    };
    const sim = computeSubjectSimulation(emptySubj, {});
    const res = solveAdminTcbrRequest(sim, {});
    expect(res.hasConductedClasses).toBe(false);
    expect(res.withoutTcbrCeilPct).toBe(0);
    expect(Number.isNaN(res.withoutTcbrRawPct)).toBe(false);
    expect(res.ladder).toEqual([]);
  });
});

describe("Fixture 1 — OOP (24SC2006) All N (4350/5700 = 77%)", () => {
  const simAllN = computeSubjectSimulation(oopAllN, {});

  it("baseline check confirms 4350/5700 = 77% ceiled", () => {
    expect(simAllN.simWeightedNum).toBe(4350);
    expect(simAllN.simWeightedDenom).toBe(5700);
    expect(simAllN.simSubjectCeilPct).toBe(77);
  });

  it("0 missed recommends [L] (87%, 87.00% raw)", () => {
    const r = solveAdminTcbrRequest(simAllN, {});
    expect(r.status).toBe("needs_tcbr");
    expect(r.recommendedFlips.map((c) => c.ltps)).toEqual(["L"]);
    expect(r.withRequestCeilPct).toBe(87);
    expect(r.withRequestRawPct).toBe(87);
    expect(r.tightCeiledMargin).toBe(false);
    expect(r.detentionWithoutTcbr).toBe(false);
  });

  it("1 L missed recommends [L] (86%, 85.29% raw)", () => {
    const r = solveAdminTcbrRequest(simAllN, { [keyL]: { miss: 1, attend: 0 } });
    expect(r.status).toBe("needs_tcbr");
    expect(r.recommendedFlips.map((c) => c.ltps)).toEqual(["L"]);
    expect(r.withRequestCeilPct).toBe(86);
    expect(r.withRequestRawPct).toBe(85.29);
    expect(r.tightCeiledMargin).toBe(false);
  });

  it("1 L + 1 P missed recommends [L] (85%, 84.47% raw) with tightCeiledMargin = true", () => {
    const r = solveAdminTcbrRequest(simAllN, {
      [keyL]: { miss: 1, attend: 0 },
      [keyP]: { miss: 1, attend: 0 },
    });
    expect(r.status).toBe("needs_tcbr");
    expect(r.recommendedFlips.map((c) => c.ltps)).toEqual(["L"]);
    expect(r.withRequestCeilPct).toBe(85);
    expect(r.withRequestRawPct).toBe(84.47);
    expect(r.tightCeiledMargin).toBe(true);
  });

  it("2 L missed recommends [L, S] (86%) and flags detentionWithoutTcbr = true (74%)", () => {
    const r = solveAdminTcbrRequest(simAllN, { [keyL]: { miss: 2, attend: 0 } });
    expect(r.status).toBe("needs_tcbr");
    expect(r.recommendedFlips.map((c) => c.ltps)).toEqual(["L", "S"]);
    expect(r.withRequestCeilPct).toBe(86);
    expect(r.withoutTcbrCeilPct).toBe(74);
    expect(r.detentionWithoutTcbr).toBe(true);
  });

  it("3 L missed swaps S out and recommends [L, P] (87%)", () => {
    const r = solveAdminTcbrRequest(simAllN, { [keyL]: { miss: 3, attend: 0 } });
    expect(r.status).toBe("needs_tcbr");
    expect(r.recommendedFlips.map((c) => c.ltps)).toEqual(["L", "P"]);
    expect(r.withRequestCeilPct).toBe(87);
    expect(r.detentionWithoutTcbr).toBe(true);
  });

  it("4 L missed recommends [L, P] (86%)", () => {
    const r = solveAdminTcbrRequest(simAllN, { [keyL]: { miss: 4, attend: 0 } });
    expect(r.status).toBe("needs_tcbr");
    expect(r.recommendedFlips.map((c) => c.ltps)).toEqual(["L", "P"]);
    expect(r.withRequestCeilPct).toBe(86);
  });

  it("5 L missed recommends all [L, P, S] (86%, needs_all_tcbr)", () => {
    const r = solveAdminTcbrRequest(simAllN, { [keyL]: { miss: 5, attend: 0 } });
    expect(r.status).toBe("needs_all_tcbr");
    expect(r.recommendedFlips.map((c) => c.ltps)).toEqual(["L", "P", "S"]);
    expect(r.withRequestCeilPct).toBe(86);
  });

  it("6 L missed is unrecoverable (84%) with recovery +2 L, +3 P, or +5 S", () => {
    const r = solveAdminTcbrRequest(simAllN, { [keyL]: { miss: 6, attend: 0 } });
    expect(r.status).toBe("unrecoverable");
    expect(r.maxWithAllTcbrCeilPct).toBe(84);
    expect(r.neededWeight).toBe(113);
    expect(r.recoveryOptions.map((o) => [o.ltps, o.count])).toEqual([
      ["L", 2],
      ["P", 3],
      ["S", 5],
    ]);
  });

  it("builds exact Reserve Ladder skipping dead subsets (S, P, P+S)", () => {
    const r = solveAdminTcbrRequest(simAllN, { [keyL]: { miss: 2, attend: 0 } });
    expect(r.ladder.map((t) => t.label)).toEqual([
      "Without TCBR",
      "Request L",
      "Request L + S",
      "Request L + P",
      "Request L + P + S",
    ]);

    expect(r.ladder[0].isSafeAtBaseline).toBe(false);
    expect(r.ladder[1].headroom.map((h) => [h.ltps, h.count])).toEqual([
      ["L", 1],
      ["P", 3],
      ["S", 7],
    ]);
    expect(r.ladder[2].headroom.map((h) => [h.ltps, h.count])).toEqual([
      ["L", 2],
      ["P", 5],
      ["S", 11],
    ]);
    expect(r.ladder[2].isActive).toBe(true);
    expect(r.ladder[3].headroom.map((h) => [h.ltps, h.count])).toEqual([
      ["L", 4],
      ["P", 9],
      ["S", 19],
    ]);
    expect(r.ladder[4].headroom.map((h) => [h.ltps, h.count])).toEqual([
      ["L", 5],
      ["P", 11],
      ["S", 23],
    ]);
  });
});

describe("Fixture 2 — OOP (24SC2006) L=Y, P=N, S=N (4350/5000 = 87%)", () => {
  const simLY = computeSubjectSimulation(oopAllN, { [keyL]: "Y" });

  it("0–1 L missed is safe_own", () => {
    expect(simLY.simWeightedDenom).toBe(5000);
    expect(simLY.simSubjectCeilPct).toBe(87);

    const r0 = solveAdminTcbrRequest(simLY, {});
    expect(r0.status).toBe("safe_own");
    expect(r0.recommendedFlips).toEqual([]);

    const r1 = solveAdminTcbrRequest(simLY, { [keyL]: { miss: 1, attend: 0 } });
    expect(r1.status).toBe("safe_own");
  });

  it("2 L missed recommends [S] (86%)", () => {
    const r = solveAdminTcbrRequest(simLY, { [keyL]: { miss: 2, attend: 0 } });
    expect(r.status).toBe("needs_tcbr");
    expect(r.recommendedFlips.map((c) => c.ltps)).toEqual(["S"]);
    expect(r.withRequestCeilPct).toBe(86);
  });

  it("3–4 L missed recommends [P] (87% / 86%)", () => {
    const r3 = solveAdminTcbrRequest(simLY, { [keyL]: { miss: 3, attend: 0 } });
    expect(r3.status).toBe("needs_tcbr");
    expect(r3.recommendedFlips.map((c) => c.ltps)).toEqual(["P"]);
    expect(r3.withRequestCeilPct).toBe(87);

    const r4 = solveAdminTcbrRequest(simLY, { [keyL]: { miss: 4, attend: 0 } });
    expect(r4.status).toBe("needs_tcbr");
    expect(r4.recommendedFlips.map((c) => c.ltps)).toEqual(["P"]);
    expect(r4.withRequestCeilPct).toBe(86);
  });

  it("5 L missed recommends [P, S] (86%, needs_all_tcbr)", () => {
    const r = solveAdminTcbrRequest(simLY, { [keyL]: { miss: 5, attend: 0 } });
    expect(r.status).toBe("needs_all_tcbr");
    expect(r.recommendedFlips.map((c) => c.ltps)).toEqual(["P", "S"]);
    expect(r.withRequestCeilPct).toBe(86);
  });

  it("6 L missed is unrecoverable (84%)", () => {
    const r = solveAdminTcbrRequest(simLY, { [keyL]: { miss: 6, attend: 0 } });
    expect(r.status).toBe("unrecoverable");
    expect(r.maxWithAllTcbrCeilPct).toBe(84);
  });
});

describe("Fixture 3 — All Y Subject (24EC3112, 3100/3600 = 87%)", () => {
  const allYSubj: RawSubject = {
    course_code: "24EC3112",
    course_name: "DISCRETE TIME SIGNAL PROCESSING",
    components: [
      {
        ltps: "L",
        section: "S-52",
        attended: 26,
        conducted: 36,
        absent: 4,
        tcbr: 6,
        fr_date: "Y",
        portal_pct: 87,
      },
      {
        ltps: "P",
        section: "S-52",
        attended: 10,
        conducted: 16,
        absent: 2,
        tcbr: 4,
        fr_date: "Y",
        portal_pct: 84,
      },
    ],
  };

  it("computes guaranteed buffer with zero N reserve and never recommends flips", () => {
    const sim = computeSubjectSimulation(allYSubj, {});
    expect(sim.simWeightedNum).toBe(3100);
    expect(sim.simWeightedDenom).toBe(3600);
    expect(sim.simSubjectCeilPct).toBe(87);

    const r = solveAdminTcbrRequest(sim, {});
    expect(r.status).toBe("safe_own");
    expect(r.reservePool).toEqual([]);
    expect(r.recommendedFlips).toEqual([]);
    // floor((310000 - 1) / 84) - 3600 = 3690 - 3600 = 90
    expect(r.guaranteedMaxExtraWeight).toBe(90);
    expect(r.guaranteedHeadroom.map((h) => [h.ltps, h.count])).toEqual([
      ["L", 0],
      ["P", 1],
    ]);
  });
});

describe("formatTcbrRequestText (Option 3 ultra-minimal)", () => {
  it("formats semester-wide output with canonical L, T, P, S order and deduplication", () => {
    expect(sortLtpsCanonical(["S", "P", "L", "T", "P"])).toEqual([
      "L",
      "T",
      "P",
      "S",
    ]);

    const text = formatTcbrRequestText("2026-2027 Odd Sem", "2400040466", [
      {
        courseCode: "24SC2006",
        courseName: "OBJECT ORIENTED PROGRAMMING",
        components: ["P", "L"],
      },
      {
        courseCode: "24EC3112",
        courseName: "DISCRETE TIME SIGNAL PROCESSING",
        components: ["L"],
      },
      {
        courseCode: "24EMPTY",
        courseName: "SKIP ME",
        components: [],
      },
    ]);

    expect(text).toBe(
      "2026-2027 Odd Sem | ID: 2400040466\n" +
        "• 24SC2006 (OBJECT ORIENTED PROGRAMMING): L, P\n" +
        "• 24EC3112 (DISCRETE TIME SIGNAL PROCESSING): L"
    );
  });

  it("returns empty string when no subject needs TCBR approval", () => {
    expect(
      formatTcbrRequestText("2026-2027 Odd Sem", "2400040466", [
        { courseCode: "24SC2006", courseName: "OOP", components: [] },
      ])
    ).toBe("");
  });
});
