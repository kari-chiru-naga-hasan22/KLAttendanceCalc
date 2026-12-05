import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  LogOut,
  Moon,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Sun,
} from "lucide-react";
import {
  buildFlipAllOverrides,
  computeSubjectSimulation,
  type AttendanceApiResponse,
  type FrDateFlag,
  type TermOption,
} from "@/lib/attendanceMath";

interface AttendanceRegisterPageProps {
  user: { student_name: string; university_id: string };
  theme: "dark" | "light";
  onToggleTheme: () => void;
  onLogout: () => void;
}

const STATUS_BADGE = {
  safe: "border-status-safe/40 bg-status-safe/15 text-status-safe",
  condonation: "border-status-warn/40 bg-status-warn/15 text-status-warn",
  detention: "border-status-danger/40 bg-status-danger/15 text-status-danger",
};

const STATUS_LABEL = {
  safe: "Safe ≥85%",
  condonation: "Condonation 75–84%",
  detention: "Detention <75%",
};

export const AttendanceRegisterPage: React.FC<AttendanceRegisterPageProps> = ({
  user,
  theme,
  onToggleTheme,
  onLogout,
}) => {
  const [data, setData] = useState<AttendanceApiResponse | null>(null);
  const [yearId, setYearId] = useState("");
  const [semId, setSemId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [overrides, setOverrides] = useState<Record<string, FrDateFlag>>({});

  const fetchRegister = useCallback(async (y = "", s = "") => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (y) qs.set("year_id", y);
      if (s) qs.set("sem_id", s);
      const res = await fetch(`/api/attendance?${qs.toString()}`, {
        credentials: "include",
      });
      if (res.status === 401) {
        onLogout();
        return;
      }
      const json = (await res.json()) as AttendanceApiResponse;
      if (!res.ok) {
        throw new Error((json as any)?.detail || "Failed to load Attendance Register");
      }
      setData(json);
      setYearId(json.options.selected_year);
      setSemId(json.options.selected_sem);
      setOverrides({});
    } catch (err: any) {
      setError(err?.message || "Could not reach KLERP");
    } finally {
      setLoading(false);
    }
  }, [onLogout]);

  useEffect(() => {
    void fetchRegister("", "");
  }, [fetchRegister]);

  const subjects = data?.subjects || [];
  const simulatedSubjects = useMemo(
    () => subjects.map((s) => computeSubjectSimulation(s, overrides)),
    [subjects, overrides]
  );

  const totalOverrides = useMemo(
    () => simulatedSubjects.reduce((acc, s) => acc + s.overrideCount, 0),
    [simulatedSubjects]
  );

  const pendingTcbrCount = useMemo(
    () =>
      subjects.reduce(
        (acc, s) =>
          acc +
          s.components.filter((c) => c.fr_date.toUpperCase() !== "Y" && c.tcbr > 0).length,
        0
      ),
    [subjects]
  );

  const toggleComponentFrDate = (key: string, currentSim: FrDateFlag, official: FrDateFlag) => {
    const next: FrDateFlag = currentSim === "Y" ? "N" : "Y";
    setOverrides((prev) => {
      const copy = { ...prev };
      if (next === official) {
        delete copy[key];
      } else {
        copy[key] = next;
      }
      return copy;
    });
  };

  const handleFlipAll = () => {
    setOverrides(buildFlipAllOverrides(subjects));
  };

  const handleResetAll = () => {
    setOverrides({});
  };

  const yearOptions: TermOption[] = data?.options?.academic_years || [];
  const semOptions: TermOption[] = data?.options?.semesters || [];

  return (
    <div className="min-h-screen bg-canvas text-ink-primary">
      {/* Compact Single-Row Top Bar */}
      <header className="sticky top-0 z-30 border-b border-hairline bg-surface-1/90 backdrop-blur-md">
        <div className="mx-auto max-w-6xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald/15 border border-emerald/40 font-mono text-xs font-bold text-emerald shrink-0">
              KL
            </div>
            <div className="min-w-0">
              <div className="font-display text-sm font-bold text-ink-primary truncate">
                Attendance &amp; TCBR Simulator
              </div>
              <div className="font-mono text-[10px] text-ink-muted truncate tabular-nums">
                {user.student_name} · {user.university_id}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(yearOptions.length > 0 || semOptions.length > 0) && (
              <div className="inline-flex items-center rounded-lg border border-hairline bg-canvas px-2 py-1 text-xs font-mono">
                {yearOptions.length > 0 && (
                  <select
                    value={yearId}
                    onChange={(e) => void fetchRegister(e.target.value, semId)}
                    aria-label="Academic Year"
                    className="bg-transparent px-1 py-0.5 text-ink-primary focus:outline-none cursor-pointer"
                  >
                    {yearOptions.map((y) => (
                      <option key={y.id} value={y.id} className="bg-surface-1 text-ink-primary">
                        {y.label}
                      </option>
                    ))}
                  </select>
                )}
                {yearOptions.length > 0 && semOptions.length > 0 && (
                  <span className="mx-1.5 h-3.5 w-px bg-hairline-strong" />
                )}
                {semOptions.length > 0 && (
                  <select
                    value={semId}
                    onChange={(e) => void fetchRegister(yearId, e.target.value)}
                    aria-label="Semester"
                    className="bg-transparent px-1 py-0.5 text-ink-primary focus:outline-none cursor-pointer"
                  >
                    {semOptions.map((s) => (
                      <option key={s.id} value={s.id} className="bg-surface-1 text-ink-primary">
                        {s.label}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => void fetchRegister(yearId, semId)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-surface-2 px-2.5 py-1.5 font-mono text-xs text-ink-primary hover:border-emerald/50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin text-emerald" : ""}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="Toggle theme"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-hairline bg-surface-2 text-ink-secondary hover:text-ink-primary"
            >
              {theme === "dark" ? (
                <Sun className="h-3.5 w-3.5 text-brass" />
              ) : (
                <Moon className="h-3.5 w-3.5 text-emerald" />
              )}
            </button>

            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-surface-2 px-2.5 py-1.5 font-mono text-xs text-ink-secondary hover:text-status-danger"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 space-y-5">
        {/* Global TCBR Quick-Actions Bar */}
        <div className="rounded-xl border border-hairline bg-surface-1 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-display text-sm font-bold text-ink-primary">
                TCBR Fr Date Simulator
              </span>
              {totalOverrides > 0 && (
                <span className="rounded-full border border-brass/40 bg-brass/15 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-brass tabular-nums">
                  {totalOverrides} override{totalOverrides === 1 ? "" : "s"} active
                </span>
              )}
            </div>
            <p className="font-mono text-[11px] text-ink-muted">
              Toggle Fr Date (N ↔ Y) to subtract TCBR from Conducted · L=100 · T=100 · P=50 · S=25
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleFlipAll}
              disabled={pendingTcbrCount === 0}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald px-3 py-1.5 font-mono text-xs font-bold text-canvas hover:opacity-90 disabled:opacity-40 transition-all"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Flip All N → Y</span>
            </button>
            <button
              type="button"
              onClick={handleResetAll}
              disabled={totalOverrides === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-hairline-strong bg-surface-2 px-3 py-1.5 font-mono text-xs text-ink-primary hover:bg-canvas disabled:opacity-40 transition-all"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset to Official ERP</span>
            </button>
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-status-danger/40 bg-status-danger/10 p-4 flex items-center gap-2.5 text-xs text-status-danger">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {loading && !data ? (
          <div className="space-y-4">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-40 rounded-xl border border-hairline bg-surface-1 animate-pulse"
              />
            ))}
          </div>
        ) : simulatedSubjects.length === 0 ? (
          <div className="rounded-xl border border-hairline bg-surface-1 p-10 text-center text-xs font-mono text-ink-muted">
            No Attendance Register records found for the selected term.
          </div>
        ) : (
          <div className="space-y-4">
            {simulatedSubjects.map((subj) => {
              const hasChanges = subj.overrideCount > 0 && subj.subjectDeltaPct !== 0;
              return (
                <section
                  key={subj.course_code}
                  className="rounded-xl border border-hairline bg-surface-1 overflow-hidden"
                >
                  {/* Subject Card Header */}
                  <div className="px-4 py-3.5 border-b border-hairline bg-surface-2/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="rounded bg-canvas border border-hairline px-2 py-0.5 font-mono text-xs font-bold text-brass">
                          {subj.course_code}
                        </span>
                        <h2 className="font-display text-sm sm:text-base font-bold text-ink-primary truncate">
                          {subj.course_name}
                        </h2>
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-ink-muted tabular-nums">
                        Weighted: {subj.simWeightedNum} / {subj.simWeightedDenom} · Raw{" "}
                        {subj.simSubjectRawPct.toFixed(2)}%
                      </div>
                    </div>

                    <div className="flex items-center gap-3 flex-wrap shrink-0">
                      <span
                        className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold ${
                          STATUS_BADGE[subj.simStatus]
                        }`}
                      >
                        {STATUS_LABEL[subj.simStatus]}
                      </span>

                      {subj.overrideCount > 0 ? (
                        <div className="flex items-center gap-2 font-mono tabular-nums">
                          <span className="text-sm text-ink-muted">
                            {subj.officialSubjectCeilPct}%
                          </span>
                          <ArrowRight className="h-3.5 w-3.5 text-ink-muted" />
                          <span className="text-xl font-extrabold text-emerald">
                            {subj.simSubjectCeilPct}%
                          </span>
                          {hasChanges && (
                            <span className="rounded-md border border-status-safe/40 bg-status-safe/15 px-2 py-0.5 text-xs font-bold text-status-safe">
                              +{subj.subjectDeltaPct}% (+{subj.subjectRawDeltaPct.toFixed(2)}%)
                            </span>
                          )}
                        </div>
                      ) : (
                        <div className="font-mono text-2xl font-extrabold text-ink-primary tabular-nums">
                          {subj.officialSubjectCeilPct}%
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Per-Component Table */}
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs font-mono tabular-nums">
                      <thead>
                        <tr className="border-b border-hairline bg-canvas/60 text-[10px] uppercase text-ink-muted">
                          <th className="px-4 py-2.5 font-medium">Component</th>
                          <th className="px-3 py-2.5 font-medium text-right">Attended</th>
                          <th className="px-3 py-2.5 font-medium text-right">Conducted</th>
                          <th className="px-3 py-2.5 font-medium text-right">TCBR</th>
                          <th className="px-3 py-2.5 font-medium text-center">Fr Date</th>
                          <th className="px-4 py-2.5 font-medium text-right">Component %</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-hairline">
                        {subj.components.map((comp) => {
                          const canToggle = comp.tcbr > 0;
                          const effChanged =
                            comp.simEffectiveConducted !== comp.officialEffectiveConducted;
                          return (
                            <tr
                              key={comp.key}
                              className={comp.isSimulated ? "bg-emerald/5" : "hover:bg-surface-2/40"}
                            >
                              <td className="px-4 py-2.5">
                                <div className="flex items-center gap-2">
                                  <span className="font-bold text-ink-primary">{comp.ltps}</span>
                                  <span className="rounded border border-hairline bg-surface-2 px-1.5 py-0.5 text-[10px] text-ink-muted">
                                    wt {comp.weight}
                                  </span>
                                  <span className="text-[10px] text-ink-muted">
                                    {comp.section}
                                  </span>
                                </div>
                              </td>
                              <td className="px-3 py-2.5 text-right text-status-safe font-semibold">
                                {comp.attended}
                              </td>
                              <td className="px-3 py-2.5 text-right text-ink-primary">
                                {effChanged ? (
                                  <span>
                                    <span className="line-through text-ink-muted mr-1.5">
                                      {comp.officialEffectiveConducted}
                                    </span>
                                    <strong className="text-emerald">
                                      {comp.simEffectiveConducted}
                                    </strong>
                                  </span>
                                ) : (
                                  <span>{comp.simEffectiveConducted}</span>
                                )}
                              </td>
                              <td className="px-3 py-2.5 text-right">
                                {comp.tcbr > 0 ? (
                                  <span className="rounded bg-brass/15 border border-brass/35 px-1.5 py-0.5 text-[11px] font-bold text-brass">
                                    {comp.tcbr}
                                  </span>
                                ) : (
                                  <span className="text-ink-muted">0</span>
                                )}
                              </td>
                              <td className="px-3 py-2.5 text-center">
                                {canToggle ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      toggleComponentFrDate(
                                        comp.key,
                                        comp.simFrDate,
                                        comp.officialFrDate
                                      )
                                    }
                                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-bold transition-all ${
                                      comp.isSimulated
                                        ? "border-emerald bg-emerald/20 text-emerald ring-2 ring-emerald/30"
                                        : comp.simFrDate === "Y"
                                        ? "border-status-safe/40 bg-status-safe/15 text-status-safe"
                                        : "border-brass/40 bg-brass/15 text-brass hover:border-emerald/50"
                                    }`}
                                    title="Click to toggle Fr Date (N ↔ Y)"
                                  >
                                    {comp.isSimulated && (
                                      <span className="h-1.5 w-1.5 rounded-full bg-emerald" />
                                    )}
                                    <span>{comp.simFrDate}</span>
                                    {comp.isSimulated && (
                                      <span className="text-[9px] uppercase opacity-80">
                                        Simulated
                                      </span>
                                    )}
                                  </button>
                                ) : (
                                  <span
                                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] opacity-60 ${
                                      comp.officialFrDate === "Y"
                                        ? "border-status-safe/30 bg-status-safe/10 text-status-safe"
                                        : "border-hairline bg-surface-2 text-ink-muted"
                                    }`}
                                    title="TCBR is 0 — toggling has no effect"
                                  >
                                    {comp.officialFrDate}
                                  </span>
                                )}
                              </td>
                              <td className="px-4 py-2.5 text-right">
                                {comp.isSimulated ? (
                                  <div className="inline-flex items-center gap-1.5">
                                    <span className="text-ink-muted">
                                      {comp.officialCompCeilPct}%
                                    </span>
                                    <span>→</span>
                                    <strong className="text-emerald">
                                      {comp.simCompCeilPct}%
                                    </strong>
                                    {comp.compDeltaPct !== 0 && (
                                      <span className="rounded bg-status-safe/15 px-1.5 py-0.5 text-[10px] font-bold text-status-safe">
                                        +{comp.compDeltaPct}%
                                      </span>
                                    )}
                                  </div>
                                ) : (
                                  <div>
                                    <span className="font-bold text-ink-primary">
                                      {comp.officialCompCeilPct}%
                                    </span>
                                    <span className="ml-1.5 text-[10px] text-ink-muted">
                                      ({comp.officialCompRawPct.toFixed(2)}%)
                                    </span>
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              );
            })}
          </div>
        )}

        <div className="pt-2 pb-6 flex items-center justify-center gap-2 font-mono text-[11px] text-ink-muted">
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald" />
          <span>Exact KL University formula · L=100 · T=100 · P=50 · S=25 · Ceiling Rounding</span>
        </div>
      </main>
    </div>
  );
};
