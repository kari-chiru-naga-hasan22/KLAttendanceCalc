import type { SimulatedComponentMetrics, SimulatedSubjectMetrics } from "./attendanceMath";

export interface ComponentPlanEntry {
  miss: number;
  attend: number;
}

export type BunkPlanMap = Record<string, ComponentPlanEntry>;

export interface ReserveComponent {
  key: string;
  ltps: string;
  weight: number;
  tcbr: number;
  deduction: number;
}

export type SolverStatus =
  | "safe_own"
  | "needs_tcbr"
  | "needs_all_tcbr"
  | "unrecoverable";

export interface RecoveryOption {
  key: string;
  ltps: string;
  weight: number;
  count: number;
}

export interface HeadroomOption {
  key: string;
  ltps: string;
  weight: number;
  count: number;
}

export interface ReserveLadderTier {
  id: string;
  label: string;
  components: ReserveComponent[];
  deduction: number;
  rawTcbrSum: number;
  effectiveDenom: number;
  baselineCeilPct: number;
  baselineRawPct: number;
  isSafeAtBaseline: boolean;
  maxExtraWeight: number;
  headroom: HeadroomOption[];
  isActive: boolean;
}

export interface AdminTcbrSolverResult {
  hasConductedClasses: boolean;
  status: SolverStatus;
  baselineNum: number;
  baselineDenom: number;
  projectedNum: number;
  projectedDenom: number;
  plannedMissCount: number;
  plannedAttendCount: number;
  withoutTcbrCeilPct: number;
  withoutTcbrRawPct: number;
  withRequestCeilPct: number;
  withRequestRawPct: number;
  withRequestDenom: number;
  recommendedFlips: ReserveComponent[];
  recommendedKeys: string[];
  recommendedDeduction: number;
  recommendedTcbrSum: number;
  reservePool: ReserveComponent[];
  totalReserveWeight: number;
  tightCeiledMargin: boolean;
  detentionWithoutTcbr: boolean;
  maxWithAllTcbrCeilPct: number;
  maxWithAllTcbrRawPct: number;
  maxWithAllTcbrDenom: number;
  neededWeight: number;
  recoveryOptions: RecoveryOption[];
  guaranteedHeadroom: HeadroomOption[];
  guaranteedMaxExtraWeight: number;
  ladder: ReserveLadderTier[];
}

export function ceiledPctInt(numerator: number, denominator: number): number {
  if (denominator <= 0) return 0;
  if (numerator <= 0) return 0;
  return Math.floor((numerator * 100 + denominator - 1) / denominator);
}

export function rawPctRounded(numerator: number, denominator: number): number {
  if (denominator <= 0) return 0;
  return Math.round((numerator / denominator) * 10000) / 100;
}

export function isSafeCeiled(numerator: number, denominator: number): boolean {
  return denominator > 0 && 100 * numerator > 84 * denominator;
}

export function isTightCeiledMargin(numerator: number, denominator: number): boolean {
  return (
    denominator > 0 &&
    100 * numerator > 84 * denominator &&
    100 * numerator < 85 * denominator
  );
}

export function isDetentionCeiled(numerator: number, denominator: number): boolean {
  return denominator > 0 && 100 * numerator <= 74 * denominator;
}

function getDistinctComponentTypes(
  components: SimulatedComponentMetrics[]
): Array<{ key: string; ltps: string; weight: number }> {
  const seen = new Set<string>();
  const out: Array<{ key: string; ltps: string; weight: number }> = [];
  for (const c of components) {
    const label = (c.ltps || "L").trim().toUpperCase();
    if (seen.has(label)) continue;
    seen.add(label);
    out.push({ key: c.key, ltps: label, weight: c.weight });
  }
  return out;
}

export function computeMaxExtraWeightFor85(numerator: number, denominator: number): number {
  if (denominator <= 0 || !isSafeCeiled(numerator, denominator)) return 0;
  return Math.max(0, Math.floor((100 * numerator - 1) / 84) - denominator);
}

export function computeHeadroomOptions(
  components: SimulatedComponentMetrics[],
  maxExtraWeight: number
): HeadroomOption[] {
  if (maxExtraWeight <= 0) return [];
  return getDistinctComponentTypes(components).map((c) => ({
    key: c.key,
    ltps: c.ltps,
    weight: c.weight,
    count: Math.floor(maxExtraWeight / c.weight),
  }));
}

export function getUnclaimedReservePool(
  components: SimulatedComponentMetrics[]
): ReserveComponent[] {
  return components
    .filter((c) => c.simFrDate !== "Y" && c.tcbr > 0)
    .map((c) => ({
      key: c.key,
      ltps: (c.ltps || "L").trim().toUpperCase(),
      weight: c.weight,
      tcbr: c.tcbr,
      deduction: c.tcbr * c.weight,
    }));
}

interface SubsetCandidate {
  items: ReserveComponent[];
  deduction: number;
  rawTcbrSum: number;
}

function enumerateNonEmptySubsets(pool: ReserveComponent[]): SubsetCandidate[] {
  const total = 1 << pool.length;
  const out: SubsetCandidate[] = [];
  for (let mask = 1; mask < total; mask += 1) {
    const items: ReserveComponent[] = [];
    let deduction = 0;
    let rawTcbrSum = 0;
    for (let i = 0; i < pool.length; i += 1) {
      if ((mask & (1 << i)) !== 0) {
        const comp = pool[i];
        items.push(comp);
        deduction += comp.deduction;
        rawTcbrSum += comp.tcbr;
      }
    }
    out.push({ items, deduction, rawTcbrSum });
  }
  return out;
}

function compareAdminPriority(a: SubsetCandidate, b: SubsetCandidate): number {
  if (a.items.length !== b.items.length) return a.items.length - b.items.length;
  if (a.deduction !== b.deduction) return a.deduction - b.deduction;
  return a.rawTcbrSum - b.rawTcbrSum;
}

function buildSubsetSignature(keys: string[]): string {
  return [...keys].sort().join("|");
}

function formatSubsetLabel(items: ReserveComponent[]): string {
  return `Request ${items.map((c) => c.ltps).join(" + ")}`;
}

export function buildReserveLadder(
  subject: SimulatedSubjectMetrics,
  reservePool: ReserveComponent[],
  activeKeys: string[],
  status: SolverStatus
): ReserveLadderTier[] {
  const A0 = subject.simWeightedNum;
  const C0 = subject.simWeightedDenom;

  if (C0 <= 0) return [];

  const activeSignature =
    status === "safe_own"
      ? "__NONE__"
      : status === "unrecoverable"
      ? "__UNRECOVERABLE__"
      : buildSubsetSignature(activeKeys);

  const baseMaxExtra = computeMaxExtraWeightFor85(A0, C0);
  const tiers: ReserveLadderTier[] = [
    {
      id: "__NONE__",
      label: "Without TCBR",
      components: [],
      deduction: 0,
      rawTcbrSum: 0,
      effectiveDenom: C0,
      baselineCeilPct: ceiledPctInt(A0, C0),
      baselineRawPct: rawPctRounded(A0, C0),
      isSafeAtBaseline: isSafeCeiled(A0, C0),
      maxExtraWeight: baseMaxExtra,
      headroom: computeHeadroomOptions(subject.components, baseMaxExtra),
      isActive: activeSignature === "__NONE__",
    },
  ];

  if (reservePool.length === 0) {
    return tiers;
  }

  const validCandidates = enumerateNonEmptySubsets(reservePool)
    .filter((sub) => {
      const cTier = C0 - sub.deduction;
      return cTier > 0 && isSafeCeiled(A0, cTier);
    })
    .sort((a, b) => {
      if (a.deduction !== b.deduction) return a.deduction - b.deduction;
      return compareAdminPriority(a, b);
    });

  // Deduplicate identical headroom/deduction tiers keeping the admin-preferred subset
  const seenHeadroom = new Set<number>();
  if (isSafeCeiled(A0, C0)) {
    seenHeadroom.add(baseMaxExtra);
  }

  const kept: SubsetCandidate[] = [];
  for (const sub of validCandidates) {
    const cTier = C0 - sub.deduction;
    const maxExtra = computeMaxExtraWeightFor85(A0, cTier);
    if (seenHeadroom.has(maxExtra)) {
      // Always retain the currently active subset only if it ties? No, solver uses
      // same priority ranking so the preferred subset is already first.
      continue;
    }
    seenHeadroom.add(maxExtra);
    kept.push(sub);
  }

  for (const sub of kept) {
    const cTier = C0 - sub.deduction;
    const maxExtra = computeMaxExtraWeightFor85(A0, cTier);
    const sig = buildSubsetSignature(sub.items.map((c) => c.key));
    tiers.push({
      id: sig,
      label: formatSubsetLabel(sub.items),
      components: sub.items,
      deduction: sub.deduction,
      rawTcbrSum: sub.rawTcbrSum,
      effectiveDenom: cTier,
      baselineCeilPct: ceiledPctInt(A0, cTier),
      baselineRawPct: rawPctRounded(A0, cTier),
      isSafeAtBaseline: true,
      maxExtraWeight: maxExtra,
      headroom: computeHeadroomOptions(subject.components, maxExtra),
      isActive: activeSignature === sig,
    });
  }

  return tiers;
}

export function solveAdminTcbrRequest(
  subject: SimulatedSubjectMetrics,
  plan: BunkPlanMap = {}
): AdminTcbrSolverResult {
  const baselineNum = subject.simWeightedNum;
  const baselineDenom = subject.simWeightedDenom;

  let addedAttendWeight = 0;
  let addedMissWeight = 0;
  let plannedMissCount = 0;
  let plannedAttendCount = 0;

  for (const comp of subject.components) {
    const entry = plan[comp.key];
    if (!entry) continue;
    const miss = Math.max(0, Math.floor(entry.miss || 0));
    const attend = Math.max(0, Math.floor(entry.attend || 0));
    plannedMissCount += miss;
    plannedAttendCount += attend;
    addedAttendWeight += attend * comp.weight;
    addedMissWeight += miss * comp.weight;
  }

  const projectedNum = baselineNum + addedAttendWeight;
  const projectedDenom = baselineDenom + addedAttendWeight + addedMissWeight;

  const reservePool = getUnclaimedReservePool(subject.components);
  const totalReserveWeight = reservePool.reduce((acc, c) => acc + c.deduction, 0);
  const maxWithAllTcbrDenom = Math.max(0, projectedDenom - totalReserveWeight);

  const withoutTcbrCeilPct = ceiledPctInt(projectedNum, projectedDenom);
  const withoutTcbrRawPct = rawPctRounded(projectedNum, projectedDenom);
  const maxWithAllTcbrCeilPct = ceiledPctInt(projectedNum, maxWithAllTcbrDenom);
  const maxWithAllTcbrRawPct = rawPctRounded(projectedNum, maxWithAllTcbrDenom);

  if (baselineDenom <= 0 && projectedDenom <= 0) {
    return {
      hasConductedClasses: false,
      status: "safe_own",
      baselineNum,
      baselineDenom,
      projectedNum,
      projectedDenom,
      plannedMissCount,
      plannedAttendCount,
      withoutTcbrCeilPct: 0,
      withoutTcbrRawPct: 0,
      withRequestCeilPct: 0,
      withRequestRawPct: 0,
      withRequestDenom: 0,
      recommendedFlips: [],
      recommendedKeys: [],
      recommendedDeduction: 0,
      recommendedTcbrSum: 0,
      reservePool,
      totalReserveWeight,
      tightCeiledMargin: false,
      detentionWithoutTcbr: false,
      maxWithAllTcbrCeilPct: 0,
      maxWithAllTcbrRawPct: 0,
      maxWithAllTcbrDenom: 0,
      neededWeight: 0,
      recoveryOptions: [],
      guaranteedHeadroom: [],
      guaranteedMaxExtraWeight: 0,
      ladder: [],
    };
  }

  const guaranteedMaxExtraWeight = computeMaxExtraWeightFor85(projectedNum, projectedDenom);
  const guaranteedHeadroom = computeHeadroomOptions(subject.components, guaranteedMaxExtraWeight);

  // 1. Check 0 flips first
  if (isSafeCeiled(projectedNum, projectedDenom)) {
    return {
      hasConductedClasses: true,
      status: "safe_own",
      baselineNum,
      baselineDenom,
      projectedNum,
      projectedDenom,
      plannedMissCount,
      plannedAttendCount,
      withoutTcbrCeilPct,
      withoutTcbrRawPct,
      withRequestCeilPct: withoutTcbrCeilPct,
      withRequestRawPct: withoutTcbrRawPct,
      withRequestDenom: projectedDenom,
      recommendedFlips: [],
      recommendedKeys: [],
      recommendedDeduction: 0,
      recommendedTcbrSum: 0,
      reservePool,
      totalReserveWeight,
      tightCeiledMargin: isTightCeiledMargin(projectedNum, projectedDenom),
      detentionWithoutTcbr: false,
      maxWithAllTcbrCeilPct,
      maxWithAllTcbrRawPct,
      maxWithAllTcbrDenom,
      neededWeight: 0,
      recoveryOptions: [],
      guaranteedHeadroom,
      guaranteedMaxExtraWeight,
      ladder: buildReserveLadder(subject, reservePool, [], "safe_own"),
    };
  }

  // 2. Exhaustively evaluate all non-empty subsets of unclaimed N reserve pool
  const winning = enumerateNonEmptySubsets(reservePool)
    .filter((sub) => {
      const cAfter = projectedDenom - sub.deduction;
      return cAfter > 0 && isSafeCeiled(projectedNum, cAfter);
    })
    .sort(compareAdminPriority);

  if (winning.length > 0) {
    const best = winning[0];
    const withRequestDenom = projectedDenom - best.deduction;
    const status: SolverStatus =
      best.items.length === reservePool.length ? "needs_all_tcbr" : "needs_tcbr";
    const recommendedKeys = best.items.map((c) => c.key);

    return {
      hasConductedClasses: true,
      status,
      baselineNum,
      baselineDenom,
      projectedNum,
      projectedDenom,
      plannedMissCount,
      plannedAttendCount,
      withoutTcbrCeilPct,
      withoutTcbrRawPct,
      withRequestCeilPct: ceiledPctInt(projectedNum, withRequestDenom),
      withRequestRawPct: rawPctRounded(projectedNum, withRequestDenom),
      withRequestDenom,
      recommendedFlips: best.items,
      recommendedKeys,
      recommendedDeduction: best.deduction,
      recommendedTcbrSum: best.rawTcbrSum,
      reservePool,
      totalReserveWeight,
      tightCeiledMargin: isTightCeiledMargin(projectedNum, withRequestDenom),
      detentionWithoutTcbr: isDetentionCeiled(projectedNum, projectedDenom),
      maxWithAllTcbrCeilPct,
      maxWithAllTcbrRawPct,
      maxWithAllTcbrDenom,
      neededWeight: 0,
      recoveryOptions: [],
      guaranteedHeadroom,
      guaranteedMaxExtraWeight,
      ladder: buildReserveLadder(subject, reservePool, recommendedKeys, status),
    };
  }

  // 3. Unrecoverable even with all unclaimed N components flipped
  const cMin = maxWithAllTcbrDenom;
  const neededWeight =
    cMin > 0 ? Math.max(0, Math.floor((84 * cMin - 100 * projectedNum) / 16) + 1) : 0;
  const recoveryOptions: RecoveryOption[] =
    neededWeight > 0
      ? getDistinctComponentTypes(subject.components).map((c) => ({
          key: c.key,
          ltps: c.ltps,
          weight: c.weight,
          count: Math.ceil(neededWeight / c.weight),
        }))
      : [];

  return {
    hasConductedClasses: true,
    status: "unrecoverable",
    baselineNum,
    baselineDenom,
    projectedNum,
    projectedDenom,
    plannedMissCount,
    plannedAttendCount,
    withoutTcbrCeilPct,
    withoutTcbrRawPct,
    withRequestCeilPct: maxWithAllTcbrCeilPct,
    withRequestRawPct: maxWithAllTcbrRawPct,
    withRequestDenom: cMin,
    recommendedFlips: [],
    recommendedKeys: [],
    recommendedDeduction: totalReserveWeight,
    recommendedTcbrSum: reservePool.reduce((acc, c) => acc + c.tcbr, 0),
    reservePool,
    totalReserveWeight,
    tightCeiledMargin: false,
    detentionWithoutTcbr: isDetentionCeiled(projectedNum, projectedDenom),
    maxWithAllTcbrCeilPct,
    maxWithAllTcbrRawPct,
    maxWithAllTcbrDenom,
    neededWeight,
    recoveryOptions,
    guaranteedHeadroom,
    guaranteedMaxExtraWeight,
    ladder: buildReserveLadder(subject, reservePool, [], "unrecoverable"),
  };
}

export const CANONICAL_LTPS_ORDER: Record<string, number> = {
  L: 0,
  T: 1,
  P: 2,
  S: 3,
};

export interface TcbrRequestCopyEntry {
  courseCode: string;
  courseName: string;
  components: string[];
}

export function sortLtpsCanonical(codes: string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of codes) {
    const code = (raw || "").trim().toUpperCase();
    if (!code || seen.has(code)) continue;
    seen.add(code);
    normalized.push(code);
  }
  return normalized.sort((a, b) => {
    const oa = CANONICAL_LTPS_ORDER[a] ?? 99;
    const ob = CANONICAL_LTPS_ORDER[b] ?? 99;
    if (oa !== ob) return oa - ob;
    return a.localeCompare(b);
  });
}

export function formatTcbrRequestText(
  termLabel: string,
  universityId: string,
  entries: TcbrRequestCopyEntry[]
): string {
  const validLines = entries
    .map((entry) => {
      const comps = sortLtpsCanonical(entry.components);
      if (comps.length === 0) return null;
      const code = entry.courseCode.trim().toUpperCase();
      const name = entry.courseName.trim();
      return `• ${code} (${name}): ${comps.join(", ")}`;
    })
    .filter((line): line is string => line !== null);

  if (validLines.length === 0) return "";

  const headerParts = [
    termLabel.trim(),
    universityId.trim() ? `ID: ${universityId.trim()}` : "",
  ].filter(Boolean);
  const header = headerParts.join(" | ");

  return header ? [header, ...validLines].join("\n") : validLines.join("\n");
}
