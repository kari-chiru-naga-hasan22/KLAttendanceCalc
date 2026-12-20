import React, { useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Calculator,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Minus,
  Plus,
  RotateCcw,
  ShieldAlert,
} from "lucide-react";
import type { SimulatedSubjectMetrics } from "@/lib/attendanceMath";
import {
  formatTcbrRequestText,
  type AdminTcbrSolverResult,
  type BunkPlanMap,
  type HeadroomOption,
} from "@/lib/tcbrBunkSolver";

interface BunkPlannerDrawerProps {
  subject: SimulatedSubjectMetrics;
  solver: AdminTcbrSolverResult;
  plan: BunkPlanMap;
  termLabel: string;
  universityId: string;
  isOpen: boolean;
  onToggleOpen: () => void;
  onAdjust: (compKey: string, field: "miss" | "attend", delta: number) => void;
  onReset: () => void;
}

function formatHeadroomList(items: HeadroomOption[], separator = " · "): string {
  if (items.length === 0) return "0 bunks";
  return items.map((h) => `${h.count} ${h.ltps}`).join(separator);
}

function formatRecoveryList(
  items: AdminTcbrSolverResult["recoveryOptions"]
): string {
  if (items.length === 0) return "";
  if (items.length === 1) return `+${items[0].count} ${items[0].ltps}`;
  if (items.length === 2) {
    return `+${items[0].count} ${items[0].ltps} or +${items[1].count} ${items[1].ltps}`;
  }
  const head = items
    .slice(0, -1)
    .map((o) => `+${o.count} ${o.ltps}`)
    .join(", ");
  const last = items[items.length - 1];
  return `${head}, or +${last.count} ${last.ltps}`;
}

export const BunkPlannerDrawer: React.FC<BunkPlannerDrawerProps> = ({
  subject,
  solver,
  plan,
  termLabel,
  universityId,
  isOpen,
  onToggleOpen,
  onAdjust,
  onReset,
}) => {
  const [copied, setCopied] = useState(false);

  const canCopySubject =
    (solver.status === "needs_tcbr" || solver.status === "needs_all_tcbr") &&
    solver.recommendedFlips.length > 0;

  const handleCopySubject = async () => {
    if (!canCopySubject) return;
    const text = formatTcbrRequestText(termLabel, universityId, [
      {
        courseCode: subject.course_code,
        courseName: subject.course_name,
        components: solver.recommendedFlips.map((c) => c.ltps),
      },
    ]);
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
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const hasPlannedChanges =
    solver.plannedMissCount > 0 || solver.plannedAttendCount > 0;
  const hasReserve = solver.reservePool.length > 0;
  const recommendedSet = new Set(solver.recommendedKeys);
  const recommendedLabels = solver.recommendedFlips
    .map((c) => c.ltps)
    .join(" + ");

  const showTeaser =
    !isOpen &&
    solver.hasConductedClasses &&
    hasReserve &&
    subject.simSubjectCeilPct < 85 &&
    (solver.status === "needs_tcbr" || solver.status === "needs_all_tcbr");

  const teaserText = showTeaser
    ? `Request ${recommendedLabels} → ${solver.withRequestCeilPct}%`
    : null;

  return (
    <div className="border-t border-hairline bg-canvas/35">
      {/* Collapsible Toggle Bar */}
      <button
        type="button"
        onClick={onToggleOpen}
        aria-expanded={isOpen}
        className="w-full px-4 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-surface-2/50 transition-colors"
      >
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          <Calculator className="h-3.5 w-3.5 text-emerald shrink-0" />
          <span className="font-display text-xs font-semibold text-ink-primary">
            Plan Bunks &amp; TCBR
          </span>
          {teaserText && (
            <span className="inline-flex items-center gap-1 rounded-full border border-brass/40 bg-brass/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-brass tabular-nums">
              {teaserText}
            </span>
          )}
          {!isOpen && hasPlannedChanges && (
            <span className="inline-flex items-center rounded-full border border-emerald/35 bg-emerald/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald tabular-nums">
              {solver.plannedMissCount > 0 ? `-${solver.plannedMissCount} miss` : ""}
              {solver.plannedMissCount > 0 && solver.plannedAttendCount > 0 ? " · " : ""}
              {solver.plannedAttendCount > 0 ? `+${solver.plannedAttendCount} att` : ""}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0 font-mono text-[10px] text-ink-muted">
          <span className="hidden sm:inline">{isOpen ? "Hide" : "Plan"}</span>
          {isOpen ? (
            <ChevronUp className="h-4 w-4" />
          ) : (
            <ChevronDown className="h-4 w-4" />
          )}
        </div>
      </button>

      {isOpen && (
        <div className="px-3 sm:px-4 pb-4 pt-3 border-t border-hairline/80 space-y-3.5">
          {!solver.hasConductedClasses ? (
            <div className="rounded-lg border border-hairline bg-surface-1 px-3.5 py-4 text-center font-mono text-xs text-ink-muted">
              No classes conducted yet — bunk planner activates once attendance is posted.
            </div>
          ) : (
            <>
              {/* 1. Top Live Result Strip */}
              <div className="rounded-xl border border-hairline bg-surface-1 p-3 sm:p-3.5 space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  {/* Left Readout */}
                  <div className="min-w-0 font-mono tabular-nums space-y-0.5">
                    {solver.status === "safe_own" ? (
                      <div className="flex items-baseline gap-2 flex-wrap">
                        <span className="text-[11px] uppercase tracking-wider text-ink-muted">
                          Projected:
                        </span>
                        <span className="text-lg font-extrabold text-status-safe">
                          {solver.withoutTcbrCeilPct}%
                        </span>
                        <span className="text-[11px] text-ink-muted">
                          ({solver.withoutTcbrRawPct.toFixed(2)}% raw)
                        </span>
                      </div>
                    ) : solver.status === "unrecoverable" ? (
                      <div className="flex items-center gap-2 flex-wrap text-xs sm:text-sm">
                        <span className="text-status-danger font-semibold">
                          Without TCBR: {solver.withoutTcbrCeilPct}%
                        </span>
                        <ArrowRight className="h-3.5 w-3.5 text-ink-muted shrink-0" />
                        <span className="text-status-danger font-extrabold">
                          Max w/ All TCBR: {solver.maxWithAllTcbrCeilPct}%
                        </span>
                        <span className="text-[11px] text-ink-muted">
                          ({solver.maxWithAllTcbrRawPct.toFixed(2)}% raw)
                        </span>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2 flex-wrap text-xs sm:text-sm">
                        <span
                          className={`font-semibold ${
                            solver.detentionWithoutTcbr
                              ? "text-status-danger"
                              : "text-status-warn"
                          }`}
                        >
                          Without TCBR: {solver.withoutTcbrCeilPct}%
                        </span>
                        <ArrowRight className="h-3.5 w-3.5 text-ink-muted shrink-0" />
                        <span className="text-status-safe font-extrabold">
                          With Request: {solver.withRequestCeilPct}%
                        </span>
                        <span className="text-[11px] text-ink-muted">
                          ({solver.withRequestRawPct.toFixed(2)}% raw)
                        </span>
                      </div>
                    )}

                    <div className="text-[10px] text-ink-muted">
                      Projected weighted: {solver.projectedNum} /{" "}
                      {solver.status === "needs_tcbr" ||
                      solver.status === "needs_all_tcbr"
                        ? `${solver.withRequestDenom} (after -${solver.recommendedDeduction} wt)`
                        : solver.projectedDenom}
                    </div>
                  </div>

                  {/* Right Action Pill + Per-Subject Copy */}
                  <div className="flex flex-col sm:items-end gap-1.5 shrink-0">
                    <div className="flex items-center gap-2 flex-wrap sm:justify-end">
                      {solver.status === "safe_own" ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-status-safe/40 bg-status-safe/15 px-3 py-1 font-mono text-[11px] font-bold text-status-safe">
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                          <span>Safe · No TCBR Needed</span>
                        </span>
                      ) : solver.status === "needs_tcbr" ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-status-warn/45 bg-status-warn/15 px-3 py-1 font-mono text-[11px] font-bold text-status-warn tabular-nums">
                          <span>
                            Request {recommendedLabels} ({solver.recommendedTcbrSum} TCBR)
                          </span>
                        </span>
                      ) : solver.status === "needs_all_tcbr" ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-status-warn/65 bg-status-warn/20 px-3 py-1 font-mono text-[11px] font-bold text-status-warn tabular-nums">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          <span>Request All ({recommendedLabels}) · Max Ceiling</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-status-danger/45 bg-status-danger/15 px-3 py-1 font-mono text-[11px] font-bold text-status-danger">
                          <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                          <span>Drops Below 85% · Do Not Bunk</span>
                        </span>
                      )}

                      {canCopySubject && (
                        <button
                          type="button"
                          onClick={() => void handleCopySubject()}
                          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 font-mono text-[10px] font-semibold transition-all ${
                            copied
                              ? "border-status-safe/45 bg-status-safe/15 text-status-safe"
                              : "border-hairline-strong bg-surface-2 text-ink-primary hover:border-emerald/50"
                          }`}
                          title="Copy TCBR request for this subject"
                        >
                          {copied ? (
                            <>
                              <Check className="h-3 w-3" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>

                    {solver.status === "needs_tcbr" && (
                      <span className="font-mono text-[10px] text-ink-muted tabular-nums">
                        {solver.recommendedFlips.length} of {solver.reservePool.length}{" "}
                        component{solver.reservePool.length === 1 ? "" : "s"}
                      </span>
                    )}

                    {solver.status === "unrecoverable" &&
                      solver.recoveryOptions.length > 0 && (
                        <span className="font-mono text-[10px] text-status-danger/90 tabular-nums">
                          Attend {formatRecoveryList(solver.recoveryOptions)} even with all TCBR
                        </span>
                      )}
                  </div>
                </div>

                {/* Detention Risk Banner */}
                {solver.detentionWithoutTcbr &&
                  (solver.status === "needs_tcbr" ||
                    solver.status === "needs_all_tcbr") && (
                    <div className="rounded-lg border border-status-warn/45 bg-status-warn/10 px-3 py-2 flex items-start gap-2 text-[11px] leading-relaxed text-status-warn">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                      <span>
                        Heads up: Without admin approval, your attendance drops to{" "}
                        <strong className="font-mono tabular-nums">
                          {solver.withoutTcbrCeilPct}%
                        </strong>{" "}
                        (Detention). Only skip this if you are sure{" "}
                        <strong className="font-mono">{recommendedLabels}</strong>{" "}
                        will be approved.
                      </span>
                    </div>
                  )}

                {/* Tight Ceiled Margin Hint */}
                {solver.tightCeiledMargin && (
                  <div className="font-mono text-[11px] text-ink-muted tabular-nums flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 rounded-full bg-status-warn shrink-0" />
                    <span>
                      Ceiled 85% (
                      {(solver.status === "safe_own"
                        ? solver.withoutTcbrRawPct
                        : solver.withRequestRawPct
                      ).toFixed(2)}
                      % raw) — zero extra margin
                    </span>
                  </div>
                )}
              </div>

              {/* 2. Per-Component Bunk & Attend Steppers */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 px-0.5">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-ink-muted">
                    Plan Future Classes
                  </span>
                  {hasPlannedChanges && (
                    <button
                      type="button"
                      onClick={onReset}
                      className="inline-flex items-center gap-1 rounded-md border border-hairline-strong bg-surface-2 px-2 py-0.5 font-mono text-[10px] font-semibold text-ink-primary hover:border-emerald/50 transition-colors"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Reset</span>
                    </button>
                  )}
                </div>

                <div className="rounded-xl border border-hairline bg-surface-1 divide-y divide-hairline overflow-hidden">
                  {subject.components.map((comp) => {
                    const entry = plan[comp.key] || { miss: 0, attend: 0 };
                    const isRecommended = recommendedSet.has(comp.key);
                    const isY = comp.simFrDate === "Y";
                    return (
                      <div
                        key={comp.key}
                        className={`px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                          isRecommended ? "bg-status-warn/5" : ""
                        }`}
                      >
                        {/* Left: Badge, Weight, Live Status Pill */}
                        <div className="flex items-center gap-2 flex-wrap min-w-0 font-mono">
                          <span className="inline-flex h-6 min-w-[24px] items-center justify-center rounded border border-hairline bg-canvas px-1.5 text-xs font-bold text-ink-primary">
                            {comp.ltps}
                          </span>
                          <span className="text-[10px] text-ink-muted tabular-nums">
                            wt {comp.weight}
                          </span>
                          {isY ? (
                            <span className="rounded-full border border-hairline bg-surface-2 px-2 py-0.5 text-[10px] text-ink-muted">
                              Y · Locked
                            </span>
                          ) : isRecommended ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-status-warn/55 bg-status-warn/20 px-2 py-0.5 text-[10px] font-bold text-status-warn shadow-[0_0_12px_rgba(229,169,60,0.22)] tabular-nums">
                              Request Y (+{comp.tcbr} TCBR)
                            </span>
                          ) : comp.tcbr > 0 ? (
                            <span className="rounded-full border border-hairline bg-surface-2 px-2 py-0.5 text-[10px] text-ink-muted tabular-nums">
                              N · Reserve ({comp.tcbr} TCBR)
                            </span>
                          ) : (
                            <span className="rounded-full border border-hairline bg-surface-2 px-2 py-0.5 text-[10px] text-ink-muted">
                              N · 0 TCBR
                            </span>
                          )}
                        </div>

                        {/* Right: Thumb-friendly Miss & Attend Steppers */}
                        <div className="flex items-center gap-2.5 flex-wrap sm:flex-nowrap shrink-0 font-mono text-xs tabular-nums">
                          {/* Miss Stepper */}
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] uppercase text-ink-muted w-9 sm:w-auto">
                              Miss
                            </span>
                            <div className="inline-flex items-center rounded-lg border border-hairline bg-canvas overflow-hidden">
                              <button
                                type="button"
                                onClick={() => onAdjust(comp.key, "miss", -1)}
                                disabled={entry.miss <= 0}
                                aria-label={`Decrease planned missed ${comp.ltps}`}
                                className="flex h-10 w-9 sm:h-9 sm:w-8 items-center justify-center text-ink-secondary hover:bg-surface-2 hover:text-ink-primary disabled:opacity-35 transition-colors"
                              >
                                <Minus className="h-3.5 w-3.5" />
                              </button>
                              <span
                                className={`min-w-[28px] text-center font-bold ${
                                  entry.miss > 0 ? "text-status-danger" : "text-ink-primary"
                                }`}
                              >
                                {entry.miss}
                              </span>
                              <button
                                type="button"
                                onClick={() => onAdjust(comp.key, "miss", 1)}
                                aria-label={`Increase planned missed ${comp.ltps}`}
                                className="flex h-10 w-9 sm:h-9 sm:w-8 items-center justify-center text-ink-secondary hover:bg-surface-2 hover:text-ink-primary transition-colors"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          {/* Attend Stepper */}
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] uppercase text-ink-muted w-11 sm:w-auto">
                              Attend
                            </span>
                            <div className="inline-flex items-center rounded-lg border border-hairline bg-canvas overflow-hidden">
                              <button
                                type="button"
                                onClick={() => onAdjust(comp.key, "attend", -1)}
                                disabled={entry.attend <= 0}
                                aria-label={`Decrease planned attended ${comp.ltps}`}
                                className="flex h-10 w-9 sm:h-9 sm:w-8 items-center justify-center text-ink-secondary hover:bg-surface-2 hover:text-ink-primary disabled:opacity-35 transition-colors"
                              >
                                <Minus className="h-3.5 w-3.5" />
                              </button>
                              <span
                                className={`min-w-[28px] text-center font-bold ${
                                  entry.attend > 0 ? "text-status-safe" : "text-ink-primary"
                                }`}
                              >
                                {entry.attend}
                              </span>
                              <button
                                type="button"
                                onClick={() => onAdjust(comp.key, "attend", 1)}
                                aria-label={`Increase planned attended ${comp.ltps}`}
                                className="flex h-10 w-9 sm:h-9 sm:w-8 items-center justify-center text-ink-secondary hover:bg-surface-2 hover:text-ink-primary transition-colors"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 3. Guaranteed Buffer (when zero N reserve) OR Reserve Ladder */}
              {!hasReserve ? (
                <div className="rounded-xl border border-hairline bg-surface-1 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 font-mono text-[11px] tabular-nums">
                  <span className="text-ink-muted">No pending N reserve</span>
                  {solver.status === "safe_own" ? (
                    <span className="text-status-safe font-semibold">
                      Safe buffer: up to{" "}
                      {formatHeadroomList(solver.guaranteedHeadroom, " / ")}
                    </span>
                  ) : (
                    <span className="text-status-danger font-semibold">
                      Currently {solver.withoutTcbrCeilPct}% — below 85%
                    </span>
                  )}
                </div>
              ) : (
                solver.ladder.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="px-0.5 font-mono text-[10px] uppercase tracking-wider text-ink-muted">
                      Reserve Ladder · Max Extra Bunks at Baseline
                    </div>
                    <div className="rounded-xl border border-hairline bg-surface-1 divide-y divide-hairline overflow-hidden">
                      {solver.ladder.map((tier) => (
                        <div
                          key={tier.id}
                          className={`px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1 font-mono text-[11px] tabular-nums transition-colors ${
                            tier.isActive
                              ? "bg-emerald/10 border-l-2 border-l-emerald"
                              : "hover:bg-surface-2/40"
                          }`}
                        >
                          <div className="flex items-center gap-2 flex-wrap min-w-0">
                            <span
                              className={`font-semibold ${
                                tier.isActive ? "text-emerald" : "text-ink-primary"
                              }`}
                            >
                              {tier.label}
                            </span>
                            {tier.deduction > 0 && (
                              <span className="text-[10px] text-ink-muted">
                                (-{tier.deduction} wt)
                              </span>
                            )}
                            {tier.isActive && (
                              <span className="rounded border border-emerald/40 bg-emerald/15 px-1.5 py-0.2 text-[9px] font-bold uppercase text-emerald">
                                Active
                              </span>
                            )}
                          </div>

                          <div
                            className={`text-[11px] ${
                              !tier.isSafeAtBaseline
                                ? "text-status-warn"
                                : tier.isActive
                                ? "text-emerald font-semibold"
                                : "text-ink-secondary"
                            }`}
                          >
                            {!tier.isSafeAtBaseline
                              ? `0 bunks (currently ${tier.baselineCeilPct}% — below 85%)`
                              : tier.maxExtraWeight === 0
                              ? "0 bunks (right at 85%)"
                              : `up to ${formatHeadroomList(tier.headroom)}`}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
