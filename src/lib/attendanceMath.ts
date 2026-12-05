export type FrDateFlag = "Y" | "N";

export interface RawComponent {
  ltps: string;
  section: string;
  attended: number;
  conducted: number;
  absent: number;
  tcbr: number;
  fr_date: FrDateFlag | string;
  portal_pct: number;
}

export interface RawSubject {
  course_code: string;
  course_name: string;
  components: RawComponent[];
}

export interface TermOption {
  id: string;
  label: string;
}

export interface AttendanceApiResponse {
  subjects: RawSubject[];
  options: {
    academic_years: TermOption[];
    semesters: TermOption[];
    selected_year: string;
    selected_sem: string;
  };
}

export const LTPS_WEIGHTS: Record<string, number> = {
  L: 100,
  T: 100,
  P: 50,
  S: 25,
};

export function getComponentWeight(ltps: string): number {
  const key = (ltps || "L").trim().toUpperCase().slice(0, 1);
  return LTPS_WEIGHTS[key] ?? 100;
}

export function ceilKlPercentage(rawPct: number): number {
  return Math.ceil(Number(rawPct.toFixed(6)));
}

export function normalizeFrDate(val: string): FrDateFlag {
  return (val || "N").trim().toUpperCase() === "Y" ? "Y" : "N";
}

export function getComponentKey(courseCode: string, ltps: string, idx: number): string {
  return `${courseCode.trim().toUpperCase()}:${ltps.trim().toUpperCase()}:${idx}`;
}

export interface SimulatedComponentMetrics {
  key: string;
  ltps: string;
  weight: number;
  section: string;
  attended: number;
  conducted: number;
  absent: number;
  tcbr: number;
  officialFrDate: FrDateFlag;
  simFrDate: FrDateFlag;
  isSimulated: boolean;
  officialEffectiveConducted: number;
  simEffectiveConducted: number;
  officialCompRawPct: number;
  officialCompCeilPct: number;
  simCompRawPct: number;
  simCompCeilPct: number;
  compDeltaPct: number;
  compRawDeltaPct: number;
}

export interface SimulatedSubjectMetrics {
  course_code: string;
  course_name: string;
  components: SimulatedComponentMetrics[];
  overrideCount: number;
  officialWeightedNum: number;
  officialWeightedDenom: number;
  officialSubjectRawPct: number;
  officialSubjectCeilPct: number;
  simWeightedNum: number;
  simWeightedDenom: number;
  simSubjectRawPct: number;
  simSubjectCeilPct: number;
  subjectDeltaPct: number;
  subjectRawDeltaPct: number;
  officialStatus: "safe" | "condonation" | "detention";
  simStatus: "safe" | "condonation" | "detention";
}

export function getAttendanceStatus(pct: number): "safe" | "condonation" | "detention" {
  if (pct >= 85) return "safe";
  if (pct >= 75) return "condonation";
  return "detention";
}

export function computeSubjectSimulation(
  subject: RawSubject,
  overrides: Record<string, FrDateFlag> = {}
): SimulatedSubjectMetrics {
  let officialWeightedNum = 0;
  let officialWeightedDenom = 0;
  let simWeightedNum = 0;
  let simWeightedDenom = 0;
  let overrideCount = 0;

  const components: SimulatedComponentMetrics[] = subject.components.map((comp, idx) => {
    const key = getComponentKey(subject.course_code, comp.ltps, idx);
    const weight = getComponentWeight(comp.ltps);
    const officialFrDate = normalizeFrDate(comp.fr_date);
    const simFrDate = overrides[key] ? normalizeFrDate(overrides[key]) : officialFrDate;
    const isSimulated = simFrDate !== officialFrDate && comp.tcbr > 0;
    if (isSimulated) overrideCount += 1;

    const officialEffectiveConducted =
      officialFrDate === "Y" ? Math.max(0, comp.conducted - comp.tcbr) : comp.conducted;
    const simEffectiveConducted =
      simFrDate === "Y" ? Math.max(0, comp.conducted - comp.tcbr) : comp.conducted;

    const officialCompRawPct =
      officialEffectiveConducted > 0
        ? (comp.attended / officialEffectiveConducted) * 100
        : 100;
    const officialCompCeilPct = ceilKlPercentage(officialCompRawPct);

    const simCompRawPct =
      simEffectiveConducted > 0 ? (comp.attended / simEffectiveConducted) * 100 : 100;
    const simCompCeilPct = ceilKlPercentage(simCompRawPct);

    const compDeltaPct = simCompCeilPct - officialCompCeilPct;
    const compRawDeltaPct = Math.round((simCompRawPct - officialCompRawPct) * 100) / 100;

    officialWeightedNum += comp.attended * weight;
    officialWeightedDenom += officialEffectiveConducted * weight;
    simWeightedNum += comp.attended * weight;
    simWeightedDenom += simEffectiveConducted * weight;

    return {
      key,
      ltps: comp.ltps,
      weight,
      section: comp.section,
      attended: comp.attended,
      conducted: comp.conducted,
      absent: comp.absent,
      tcbr: comp.tcbr,
      officialFrDate,
      simFrDate,
      isSimulated,
      officialEffectiveConducted,
      simEffectiveConducted,
      officialCompRawPct: Math.round(officialCompRawPct * 100) / 100,
      officialCompCeilPct,
      simCompRawPct: Math.round(simCompRawPct * 100) / 100,
      simCompCeilPct,
      compDeltaPct,
      compRawDeltaPct,
    };
  });

  const officialSubjectRawPct =
    officialWeightedDenom > 0 ? (officialWeightedNum / officialWeightedDenom) * 100 : 100;
  const officialSubjectCeilPct = ceilKlPercentage(officialSubjectRawPct);

  const simSubjectRawPct =
    simWeightedDenom > 0 ? (simWeightedNum / simWeightedDenom) * 100 : 100;
  const simSubjectCeilPct = ceilKlPercentage(simSubjectRawPct);

  return {
    course_code: subject.course_code,
    course_name: subject.course_name,
    components,
    overrideCount,
    officialWeightedNum,
    officialWeightedDenom,
    officialSubjectRawPct: Math.round(officialSubjectRawPct * 100) / 100,
    officialSubjectCeilPct,
    simWeightedNum,
    simWeightedDenom,
    simSubjectRawPct: Math.round(simSubjectRawPct * 100) / 100,
    simSubjectCeilPct,
    subjectDeltaPct: simSubjectCeilPct - officialSubjectCeilPct,
    subjectRawDeltaPct: Math.round((simSubjectRawPct - officialSubjectRawPct) * 100) / 100,
    officialStatus: getAttendanceStatus(officialSubjectCeilPct),
    simStatus: getAttendanceStatus(simSubjectCeilPct),
  };
}

export function buildFlipAllOverrides(subjects: RawSubject[]): Record<string, FrDateFlag> {
  const overrides: Record<string, FrDateFlag> = {};
  for (const subj of subjects) {
    subj.components.forEach((comp, idx) => {
      if (normalizeFrDate(comp.fr_date) === "N" && comp.tcbr > 0) {
        overrides[getComponentKey(subj.course_code, comp.ltps, idx)] = "Y";
      }
    });
  }
  return overrides;
}
