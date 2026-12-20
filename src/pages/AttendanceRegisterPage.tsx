import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  LogOut,
  Moon,
  Radio,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Sun,
} from "lucide-react";
import {
  buildFlipAllOverrides,
  computeSubjectSimulation,
  computeUpcomingSlotSkipImpact,
  type AttendanceApiResponse,
  type FrDateFlag,
  type RawSubject,
  type TermOption,
} from "@/lib/attendanceMath";
import {
  evaluateSlotPostingStatus,
  getIstDateParts,
  getSlotTimeRange,
  getTodaySlotsSorted,
  resolveLiveOrNextClass,
  type TimetableResponse,
  type TimetableSlot,
  type TodayStatusEntry,
  type TodayStatusResponse,
} from "@/lib/periodTimings";
import {
  formatTcbrRequestText,
  solveAdminTcbrRequest,
  type BunkPlanMap,
} from "@/lib/tcbrBunkSolver";
import { BunkPlannerDrawer } from "@/components/BunkPlannerDrawer";
import { MadeBySunnyBadge } from "@/components/MadeBySunnyBadge";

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

const TODAY_STATUS_CACHE_TTL_MS = 4 * 60 * 1000;

function matchRegisterComponentForSlot(
  subjects: RawSubject[],
  slot: TimetableSlot
): { key: string; registerUrl: string } | null {
  const code = slot.course_code.trim().toUpperCase();
  const ltps = slot.ltps.trim().toUpperCase();
  const subj = subjects.find((s) => s.course_code.trim().toUpperCase() === code);
  if (!subj) return null;
  const exact = subj.components.find(
    (c) => c.ltps.trim().toUpperCase() === ltps && c.register_url
  );
  if (exact && exact.register_url) {
    return { key: `${code}:${ltps}`, registerUrl: exact.register_url };
  }
  const fallback = subj.components.find((c) => Boolean(c.register_url));
  if (fallback && fallback.register_url) {
    return { key: `${code}:${ltps}`, registerUrl: fallback.register_url };
  }
  return null;
}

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
  const [openPlanners, setOpenPlanners] = useState<Record<string, boolean>>({});
  const [bunkPlans, setBunkPlans] = useState<Record<string, BunkPlanMap>>({});
  const [copiedAll, setCopiedAll] = useState(false);
  const [timetable, setTimetable] = useState<TimetableResponse | null>(null);
  const [todayStatuses, setTodayStatuses] = useState<Record<string, TodayStatusEntry[]>>({});
  const [statusCheckedAt, setStatusCheckedAt] = useState<string>("");
  const [checkingToday, setCheckingToday] = useState(false);
  const [todayStripOpen, setTodayStripOpen] = useState(true);
  const [nowTick, setNowTick] = useState(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(new Date()), 30000);
    return () => window.clearInterval(id);
  }, []);

  const loadTodayStatus = useCallback(
    async (
      subjectsList: RawSubject[],
      tt: TimetableResponse | null,
      yId: string,
      sId: string,
      force = false
    ) => {
      if (!tt || subjectsList.length === 0) {
        setTodayStatuses({});
        return;
      }
      const { isoDate } = getIstDateParts();
      const todaySlots = getTodaySlotsSorted(tt.weekly);
      if (todaySlots.length === 0) {
        setTodayStatuses({});
        return;
      }

      const compMap = new Map<string, string>();
      for (const slot of todaySlots) {
        const matched = matchRegisterComponentForSlot(subjectsList, slot);
        if (matched && !compMap.has(matched.key)) {
          compMap.set(matched.key, matched.registerUrl);
        }
      }
      if (compMap.size === 0) {
        setTodayStatuses({});
        return;
      }

      const cacheKey = `kl_today_status:${user.university_id}:${yId}:${sId}:${isoDate}`;
      if (!force) {
        try {
          const raw = sessionStorage.getItem(cacheKey);
          if (raw) {
            const parsed = JSON.parse(raw) as {
              ts: number;
              statuses: Record<string, TodayStatusEntry[]>;
              checked_at: string;
            };
            if (Date.now() - parsed.ts < TODAY_STATUS_CACHE_TTL_MS) {
              setTodayStatuses(parsed.statuses || {});
              setStatusCheckedAt(parsed.checked_at || "");
              return;
            }
          }
        } catch {
          // ignore cache errors
        }
      }

      setCheckingToday(true);
      try {
        const res = await fetch("/api/attendance/today-status", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            date: isoDate,
            components: Array.from(compMap.entries()).map(([key, register_url]) => ({
              key,
              register_url,
            })),
          }),
        });
        if (!res.ok) return;
        const json = (await res.json()) as TodayStatusResponse;
        setTodayStatuses(json.statuses || {});
        setStatusCheckedAt(json.checked_at || "");
        try {
          sessionStorage.setItem(
            cacheKey,
            JSON.stringify({
              ts: Date.now(),
              statuses: json.statuses || {},
              checked_at: json.checked_at || "",
            })
          );
        } catch {
          // ignore storage quota
        }
      } catch {
        // non-fatal background check
      } finally {
        setCheckingToday(false);
      }
    },
    [user.university_id]
  );

  const fetchTimetableAndStatus = useCallback(
    async (subjectsList: RawSubject[], yId: string, sId: string) => {
      if (subjectsList.length === 0) {
        setTimetable(null);
        setTodayStatuses({});
        return;
      }
      try {
        const qs = new URLSearchParams();
        if (yId) qs.set("year_id", yId);
        if (sId) qs.set("sem_id", sId);
        const res = await fetch(`/api/timetable?${qs.toString()}`, {
          credentials: "include",
        });
        if (!res.ok) return;
        const tt = (await res.json()) as TimetableResponse;
        setTimetable(tt);
        void loadTodayStatus(subjectsList, tt, yId, sId, false);
      } catch {
        // non-fatal background fetch
      }
    },
    [loadTodayStatus]
  );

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
      setBunkPlans({});
      setOpenPlanners({});
      void fetchTimetableAndStatus(
        json.subjects || [],
        json.options.selected_year,
        json.options.selected_sem
      );
    } catch (err: any) {
      setError(err?.message || "Could not reach KLERP");
    } finally {
      setLoading(false);
    }
  }, [fetchTimetableAndStatus, onLogout]);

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

  const togglePlannerOpen = (courseCode: string) => {
    setOpenPlanners((prev) => ({ ...prev, [courseCode]: !prev[courseCode] }));
  };

  const adjustPlannedClass = (
    courseCode: string,
    compKey: string,
    field: "miss" | "attend",
    delta: number
  ) => {
    setBunkPlans((prev) => {
      const subjectPlan = prev[courseCode] || {};
      const current = subjectPlan[compKey] || { miss: 0, attend: 0 };
      const nextVal = Math.max(0, current[field] + delta);
      const nextEntry = { ...current, [field]: nextVal };
      const nextSubjectPlan = { ...subjectPlan };
      if (nextEntry.miss === 0 && nextEntry.attend === 0) {
        delete nextSubjectPlan[compKey];
      } else {
        nextSubjectPlan[compKey] = nextEntry;
      }
      return { ...prev, [courseCode]: nextSubjectPlan };
    });
  };

  const resetSubjectPlan = (courseCode: string) => {
    setBunkPlans((prev) => {
      if (!prev[courseCode]) return prev;
      const copy = { ...prev };
      delete copy[courseCode];
      return copy;
    });
  };

  const yearOptions: TermOption[] = data?.options?.academic_years || [];
  const semOptions: TermOption[] = data?.options?.semesters || [];

  const termLabel = useMemo(() => {
    const yearLabel = yearOptions.find((y) => y.id === yearId)?.label || "";
    const semLabel = semOptions.find((s) => s.id === semId)?.label || "";
    return [yearLabel, semLabel].filter(Boolean).join(" ").trim();
  }, [yearOptions, semOptions, yearId, semId]);

  const solverByCourse = useMemo(() => {
    const map = new Map<string, ReturnType<typeof solveAdminTcbrRequest>>();
    for (const s of simulatedSubjects) {
      map.set(s.course_code, solveAdminTcbrRequest(s, bunkPlans[s.course_code] || {}));
    }
    return map;
  }, [simulatedSubjects, bunkPlans]);

  const semesterRequestEntries = useMemo(() => {
    const entries: Array<{
      courseCode: string;
      courseName: string;
      components: string[];
    }> = [];
    for (const s of simulatedSubjects) {
      const solver = solverByCourse.get(s.course_code);
      if (
        solver &&
        (solver.status === "needs_tcbr" || solver.status === "needs_all_tcbr") &&
        solver.recommendedFlips.length > 0
      ) {
        entries.push({
          courseCode: s.course_code,
          courseName: s.course_name,
          components: solver.recommendedFlips.map((c) => c.ltps),
        });
      }
    }
    return entries;
  }, [simulatedSubjects, solverByCourse]);

  const handleCopyAllRequests = async () => {
    const text = formatTcbrRequestText(
      termLabel,
      user.university_id,
      semesterRequestEntries
    );
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
    setCopiedAll(true);
    window.setTimeout(() => setCopiedAll(false), 1800);
  };

  const subjectByCode = useMemo(() => {
    const map = new Map<string, (typeof simulatedSubjects)[number]>();
    for (const s of simulatedSubjects) {
      map.set(s.course_code.trim().toUpperCase(), s);
    }
    return map;
  }, [simulatedSubjects]);

  const liveStatus = useMemo(
    () => resolveLiveOrNextClass(timetable?.weekly, nowTick),
    [timetable, nowTick]
  );

  const todaySlots = useMemo(
    () => getTodaySlotsSorted(timetable?.weekly, nowTick),
    [timetable, nowTick]
  );

  const { minutesOfDay: currentIstMinutes } = useMemo(
    () => getIstDateParts(nowTick),
    [nowTick]
  );

  return (
    <div className="min-h-screen bg-canvas text-ink-primary">
      {/* Sticky Top Header (Zero-Overlap Flex Layout) */}
      <header className="sticky top-0 z-30 border-b border-hairline bg-surface-1/90 backdrop-blur-md">
        <div className="mx-auto max-w-6xl px-4 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            {/* Left Controls: App Title, Student ID, Term Dropdowns */}
            <div className="flex flex-wrap items-center gap-3 min-w-0">
              <div className="flex items-center gap-2.5 min-w-0">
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

              {(yearOptions.length > 0 || semOptions.length > 0) && (
                <div className="inline-flex items-center rounded-lg border border-hairline bg-canvas px-2 py-1 text-xs font-mono shrink-0">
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
            </div>

            {/* Desktop Center Slot (≥1024px) */}
            <div className="hidden lg:flex flex-1 items-center justify-center min-w-0 px-2">
              <MadeBySunnyBadge />
            </div>

            {/* Right Controls: Refresh, Theme Toggle, Sign Out */}
            <div className="flex items-center gap-2 shrink-0">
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

          {/* Mobile & Tablet Sub-row (<1024px) */}
          <div className="flex lg:hidden items-center justify-center pt-2 mt-2 border-t border-hairline/70 dark:border-white/5">
            <MadeBySunnyBadge />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 space-y-5">
        {/* LIVE NOW Banner */}
        {timetable && (
          <section className="rounded-xl border border-hairline bg-surface-1 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            {liveStatus.state === "live" && liveStatus.slot ? (
              (() => {
                const slot = liveStatus.slot;
                const subj = subjectByCode.get(slot.course_code.trim().toUpperCase());
                const key = `${slot.course_code.trim().toUpperCase()}:${slot.ltps.trim().toUpperCase()}`;
                const posting = evaluateSlotPostingStatus(slot, todayStatuses[key]);
                return (
                  <>
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald/45 bg-emerald/15 px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-emerald">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald animate-pulse" />
                          LIVE NOW
                        </span>
                        <span className="rounded bg-canvas border border-hairline px-2 py-0.5 font-mono text-xs font-bold text-brass">
                          {slot.course_code}
                        </span>
                        <span className="font-display text-sm font-bold text-ink-primary truncate">
                          {subj?.course_name || slot.course_code}
                        </span>
                        <span className="rounded border border-hairline bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary">
                          {slot.ltps}
                        </span>
                        {slot.room && (
                          <span className="font-mono text-[11px] text-ink-muted">
                            · {slot.room}
                          </span>
                        )}
                      </div>
                      <div className="font-mono text-[11px] text-ink-muted tabular-nums flex items-center gap-2 flex-wrap">
                        <Clock className="h-3 w-3 text-emerald" />
                        <span>
                          Ends in {liveStatus.minutesRemaining} min
                          {liveStatus.minutesRemaining === 1 ? "" : "s"} ({liveStatus.startTime}–
                          {liveStatus.endTime})
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 flex-wrap">
                      {posting.kind === "present" ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-status-safe/45 bg-status-safe/15 px-3 py-1 font-mono text-xs font-bold text-status-safe tabular-nums">
                          <Radio className="h-3.5 w-3.5" />
                          Posted · Present ({posting.summaryText})
                        </span>
                      ) : posting.kind === "absent" ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-status-danger/45 bg-status-danger/15 px-3 py-1 font-mono text-xs font-bold text-status-danger tabular-nums">
                          <Radio className="h-3.5 w-3.5" />
                          Posted · Absent ({posting.summaryText})
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-brass/40 bg-brass/15 px-3 py-1 font-mono text-xs font-semibold text-brass">
                          Not Posted Yet
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          void loadTodayStatus(subjects, timetable, yearId, semId, true)
                        }
                        disabled={checkingToday}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-surface-2 px-2.5 py-1 font-mono text-[11px] text-ink-primary hover:border-emerald/50 disabled:opacity-50"
                        title={
                          statusCheckedAt ? `Last checked ${statusCheckedAt}` : "Re-check register"
                        }
                      >
                        <RefreshCw
                          className={`h-3 w-3 ${checkingToday ? "animate-spin text-emerald" : ""}`}
                        />
                        <span>Re-check</span>
                      </button>
                    </div>
                  </>
                );
              })()
            ) : liveStatus.state === "upcoming" && liveStatus.slot ? (
              <>
                <div className="flex items-center gap-2 flex-wrap font-mono text-xs text-ink-secondary">
                  <Clock className="h-3.5 w-3.5 text-brass shrink-0" />
                  <span>
                    Up Next in{" "}
                    <strong className="text-ink-primary tabular-nums">
                      {liveStatus.minutesUntilStart} min
                      {liveStatus.minutesUntilStart === 1 ? "" : "s"}
                    </strong>{" "}
                    ·{" "}
                    <span className="text-brass font-bold">{liveStatus.slot.course_code}</span> (
                    {liveStatus.slot.ltps}) · {liveStatus.startTime}–{liveStatus.endTime}
                    {liveStatus.slot.room ? ` · ${liveStatus.slot.room}` : ""}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void loadTodayStatus(subjects, timetable, yearId, semId, true)}
                  disabled={checkingToday}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-surface-2 px-2.5 py-1 font-mono text-[11px] text-ink-primary hover:border-emerald/50 disabled:opacity-50 self-start sm:self-auto"
                >
                  <RefreshCw
                    className={`h-3 w-3 ${checkingToday ? "animate-spin text-emerald" : ""}`}
                  />
                  <span>Re-check</span>
                </button>
              </>
            ) : (
              <>
                <div className="flex items-center gap-2 flex-wrap font-mono text-xs text-ink-muted">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald shrink-0" />
                  <span>
                    Classes wrapped for today
                    {liveStatus.nextDayLabel && liveStatus.nextDayFirstSlot
                      ? ` · Next: ${liveStatus.nextDayLabel} ${liveStatus.nextDayStartTime} (${liveStatus.nextDayFirstSlot.course_code})`
                      : ""}
                  </span>
                </div>
                {todaySlots.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void loadTodayStatus(subjects, timetable, yearId, semId, true)}
                    disabled={checkingToday}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-surface-2 px-2.5 py-1 font-mono text-[11px] text-ink-primary hover:border-emerald/50 disabled:opacity-50 self-start sm:self-auto"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${checkingToday ? "animate-spin text-emerald" : ""}`}
                    />
                    <span>Re-check</span>
                  </button>
                )}
              </>
            )}
          </section>
        )}

        {/* Today's Classes & Skip Check Strip */}
        {todaySlots.length > 0 && (
          <section className="rounded-xl border border-hairline bg-surface-1 overflow-hidden">
            <button
              type="button"
              onClick={() => setTodayStripOpen((v) => !v)}
              className="w-full px-4 py-2.5 bg-surface-2/50 flex items-center justify-between gap-2 text-left hover:bg-surface-2/80 transition-colors"
            >
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-display text-xs font-bold text-ink-primary">
                  Today&apos;s Classes &amp; Skip Check
                </span>
                <span className="font-mono text-[10px] text-ink-muted tabular-nums">
                  ({todaySlots.length} scheduled · IST)
                </span>
              </div>
              {todayStripOpen ? (
                <ChevronUp className="h-4 w-4 text-ink-muted shrink-0" />
              ) : (
                <ChevronDown className="h-4 w-4 text-ink-muted shrink-0" />
              )}
            </button>

            {todayStripOpen && (
              <div className="divide-y divide-hairline">
                {todaySlots.map((slot, idx) => {
                  const { startTime, endTime, startMin, endMin } = getSlotTimeRange(slot);
                  const code = slot.course_code.trim().toUpperCase();
                  const ltps = slot.ltps.trim().toUpperCase();
                  const key = `${code}:${ltps}`;
                  const posting = evaluateSlotPostingStatus(slot, todayStatuses[key]);
                  const subj = subjectByCode.get(code);
                  const isUpcoming = currentIstMinutes < startMin;
                  const isLive = currentIstMinutes >= startMin && currentIstMinutes < endMin;

                  return (
                    <div
                      key={`${key}:${slot.period_start}:${idx}`}
                      className={`px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 font-mono text-xs tabular-nums ${
                        isLive ? "bg-emerald/5" : ""
                      }`}
                    >
                      <div className="flex items-center gap-2.5 flex-wrap min-w-0">
                        <span className="text-[11px] text-ink-muted w-24 shrink-0">
                          {startTime}–{endTime}
                        </span>
                        <span className="rounded bg-canvas border border-hairline px-1.5 py-0.5 text-[11px] font-bold text-brass">
                          {code}
                        </span>
                        <span className="text-[11px] text-ink-secondary">
                          ({ltps} · {slot.periods}p)
                        </span>
                        {subj && (
                          <span className="font-sans text-xs text-ink-primary truncate max-w-[240px]">
                            {subj.course_name}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0 flex-wrap">
                        {posting.kind === "present" ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-status-safe/40 bg-status-safe/15 px-2.5 py-0.5 text-[11px] font-bold text-status-safe">
                            Present · {posting.summaryText}
                          </span>
                        ) : posting.kind === "absent" ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-status-danger/40 bg-status-danger/15 px-2.5 py-0.5 text-[11px] font-bold text-status-danger">
                            Absent · {posting.summaryText}
                          </span>
                        ) : isUpcoming && subj ? (
                          (() => {
                            const impact = computeUpcomingSlotSkipImpact(
                              subj,
                              ltps,
                              slot.periods
                            );
                            const badgeCls =
                              impact.verdict === "safe"
                                ? "border-status-safe/40 bg-status-safe/15 text-status-safe"
                                : impact.verdict === "condoned"
                                ? "border-status-warn/40 bg-status-warn/15 text-status-warn"
                                : "border-status-danger/40 bg-status-danger/15 text-status-danger";
                            return (
                              <div className="flex items-center gap-2">
                                <span className="text-[11px] text-ink-muted">
                                  Skip: {impact.currentPct}% → {impact.afterSkipPct}%
                                </span>
                                <span
                                  className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${badgeCls}`}
                                >
                                  {impact.verdictLabel}
                                </span>
                              </div>
                            );
                          })()
                        ) : (
                          <span className="rounded-full border border-hairline bg-surface-2 px-2.5 py-0.5 text-[10px] text-ink-muted">
                            Not Posted
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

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
              onClick={() => void handleCopyAllRequests()}
              disabled={semesterRequestEntries.length === 0}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-mono text-xs font-semibold transition-all disabled:opacity-40 ${
                copiedAll
                  ? "border-status-safe/45 bg-status-safe/15 text-status-safe"
                  : "border-status-warn/45 bg-status-warn/15 text-status-warn hover:border-status-warn"
              }`}
            >
              {copiedAll ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  <span>Copied Requests</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>
                    Copy TCBR Requests
                    {semesterRequestEntries.length > 0
                      ? ` (${semesterRequestEntries.length})`
                      : ""}
                  </span>
                </>
              )}
            </button>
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
              const isPlannerOpen = Boolean(openPlanners[subj.course_code]);
              const subjectPlan = bunkPlans[subj.course_code] || {};
              const solver =
                solverByCourse.get(subj.course_code) ||
                solveAdminTcbrRequest(subj, subjectPlan);
              const recommendedKeySet = new Set(solver.recommendedKeys);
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
                            <span
                              className={`rounded-md border px-2 py-0.5 text-xs font-bold ${
                                subj.subjectDeltaPct > 0
                                  ? "border-status-safe/40 bg-status-safe/15 text-status-safe"
                                  : "border-status-danger/40 bg-status-danger/15 text-status-danger"
                              }`}
                            >
                              {subj.subjectDeltaPct > 0 ? "+" : ""}
                              {subj.subjectDeltaPct}% (
                              {subj.subjectRawDeltaPct > 0 ? "+" : ""}
                              {subj.subjectRawDeltaPct.toFixed(2)}%)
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
                                  {(() => {
                                    const compStatusKey = `${subj.course_code
                                      .trim()
                                      .toUpperCase()}:${comp.ltps.trim().toUpperCase()}`;
                                    const entries = todayStatuses[compStatusKey] || [];
                                    if (entries.length === 0) return null;
                                    const hasAbsent = entries.some((e) =>
                                      e.status.toUpperCase().startsWith("A")
                                    );
                                    const tagText = entries
                                      .map((e) => e.status)
                                      .join("/");
                                    return (
                                      <span
                                        className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${
                                          hasAbsent
                                            ? "border-status-danger/40 bg-status-danger/15 text-status-danger"
                                            : "border-status-safe/40 bg-status-safe/15 text-status-safe"
                                        }`}
                                        title={entries
                                          .map((e) => `H${e.hour}: ${e.status}`)
                                          .join(", ")}
                                      >
                                        Today: {tagText}
                                      </span>
                                    );
                                  })()}
                                </div>
                              </td>
                              <td className="px-3 py-2.5 text-right text-status-safe font-semibold">
                                {comp.attended}
                              </td>
                              <td className="px-3 py-2.5 text-right text-ink-primary">
                                {comp.conducted}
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
                                <div className="inline-flex flex-col items-center gap-1">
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
                                  {isPlannerOpen &&
                                    comp.simFrDate !== "Y" &&
                                    recommendedKeySet.has(comp.key) && (
                                      <span className="rounded-full border border-status-warn/55 bg-status-warn/20 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-status-warn shadow-[0_0_10px_rgba(229,169,60,0.2)]">
                                        Request Y
                                      </span>
                                    )}
                                </div>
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
                                      <span
                                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                          comp.compDeltaPct > 0
                                            ? "bg-status-safe/15 text-status-safe"
                                            : "bg-status-danger/15 text-status-danger"
                                        }`}
                                      >
                                        {comp.compDeltaPct > 0 ? "+" : ""}
                                        {comp.compDeltaPct}%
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

                  {/* Collapsible Bunk Planner & Admin TCBR Request Solver */}
                  <BunkPlannerDrawer
                    subject={subj}
                    solver={solver}
                    plan={subjectPlan}
                    termLabel={termLabel}
                    universityId={user.university_id}
                    isOpen={isPlannerOpen}
                    onToggleOpen={() => togglePlannerOpen(subj.course_code)}
                    onAdjust={(compKey, field, delta) =>
                      adjustPlannedClass(subj.course_code, compKey, field, delta)
                    }
                    onReset={() => resetSubjectPlan(subj.course_code)}
                  />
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
