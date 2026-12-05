export interface TimetableSlot {
  day: string;
  period_start: number;
  period_end: number;
  periods: number;
  start_time: string;
  end_time: string;
  course_code: string;
  ltps: string;
  room: string;
  label: string;
}

export interface TimetableResponse {
  weekly: Record<string, TimetableSlot[]>;
  today_day: string;
  today: TimetableSlot[];
}

export interface TodayStatusEntry {
  hour: number;
  status: string;
}

export interface TodayStatusResponse {
  date: string;
  checked_at: string;
  statuses: Record<string, TodayStatusEntry[]>;
}

export const KL_PERIOD_TIMES: Record<number, { start: string; end: string }> = {
  1: { start: "07:10", end: "08:00" },
  2: { start: "08:00", end: "08:50" },
  3: { start: "09:20", end: "10:10" },
  4: { start: "10:10", end: "11:00" },
  5: { start: "11:10", end: "12:00" },
  6: { start: "12:00", end: "12:50" },
  7: { start: "13:45", end: "14:35" },
  8: { start: "14:35", end: "15:25" },
  9: { start: "15:40", end: "16:30" },
  10: { start: "16:30", end: "17:20" },
  11: { start: "17:20", end: "18:10" },
  12: { start: "18:10", end: "19:00" },
  13: { start: "19:00", end: "19:50" },
};

const DAY_KEYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"] as const;

export function parseTimeToMinutes(hhmm: string): number {
  const m = (hhmm || "").trim().match(/^(\d{1,2}):(\d{2})/);
  if (!m) return -1;
  return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
}

export function getSlotTimeRange(slot: TimetableSlot): {
  startTime: string;
  endTime: string;
  startMin: number;
  endMin: number;
} {
  const fallbackStart = KL_PERIOD_TIMES[slot.period_start]?.start || "09:20";
  const fallbackEnd = KL_PERIOD_TIMES[slot.period_end]?.end || "10:10";
  const startTime =
    slot.start_time && /^\d{1,2}:\d{2}/.test(slot.start_time) ? slot.start_time : fallbackStart;
  const endTime =
    slot.end_time && /^\d{1,2}:\d{2}/.test(slot.end_time) ? slot.end_time : fallbackEnd;
  return {
    startTime,
    endTime,
    startMin: parseTimeToMinutes(startTime),
    endMin: parseTimeToMinutes(endTime),
  };
}

export function getIstDateParts(now = new Date()): {
  dayKey: (typeof DAY_KEYS)[number];
  dayIndex: number;
  minutesOfDay: number;
  isoDate: string;
} {
  const utcMs = now.getTime() + now.getTimezoneOffset() * 60000;
  const istDate = new Date(utcMs + 5.5 * 3600000);
  const dayIndex = istDate.getDay();
  const y = istDate.getFullYear();
  const m = String(istDate.getMonth() + 1).padStart(2, "0");
  const d = String(istDate.getDate()).padStart(2, "0");
  return {
    dayKey: DAY_KEYS[dayIndex],
    dayIndex,
    minutesOfDay: istDate.getHours() * 60 + istDate.getMinutes(),
    isoDate: `${y}-${m}-${d}`,
  };
}

export function getTodaySlotsSorted(
  weekly: Record<string, TimetableSlot[]> | undefined | null,
  now = new Date()
): TimetableSlot[] {
  const { dayKey } = getIstDateParts(now);
  if (dayKey === "SUN" || !weekly?.[dayKey]) return [];
  return [...weekly[dayKey]].sort(
    (a, b) => getSlotTimeRange(a).startMin - getSlotTimeRange(b).startMin
  );
}

export interface LiveClassStatus {
  state: "live" | "upcoming" | "wrapped";
  slot?: TimetableSlot;
  startTime?: string;
  endTime?: string;
  minutesRemaining?: number;
  minutesUntilStart?: number;
  nextDayLabel?: string;
  nextDayFirstSlot?: TimetableSlot;
  nextDayStartTime?: string;
}

export function resolveLiveOrNextClass(
  weekly: Record<string, TimetableSlot[]> | undefined | null,
  now = new Date()
): LiveClassStatus {
  const { dayIndex, minutesOfDay } = getIstDateParts(now);
  const todaySlots = getTodaySlotsSorted(weekly, now);

  for (const slot of todaySlots) {
    const { startTime, endTime, startMin, endMin } = getSlotTimeRange(slot);
    if (startMin < 0 || endMin < 0) continue;

    if (minutesOfDay >= startMin && minutesOfDay < endMin) {
      return {
        state: "live",
        slot,
        startTime,
        endTime,
        minutesRemaining: Math.max(1, endMin - minutesOfDay),
      };
    }

    if (minutesOfDay < startMin) {
      return {
        state: "upcoming",
        slot,
        startTime,
        endTime,
        minutesUntilStart: Math.max(1, startMin - minutesOfDay),
      };
    }
  }

  for (let offset = 1; offset <= 6; offset++) {
    const nextIdx = (dayIndex + offset) % 7;
    if (nextIdx === 0) continue;
    const nextKey = DAY_KEYS[nextIdx];
    const nextSlots = weekly?.[nextKey];
    if (Array.isArray(nextSlots) && nextSlots.length > 0) {
      const sorted = [...nextSlots].sort(
        (a, b) => getSlotTimeRange(a).startMin - getSlotTimeRange(b).startMin
      );
      const first = sorted[0];
      const { startTime } = getSlotTimeRange(first);
      return {
        state: "wrapped",
        nextDayLabel: offset === 1 ? "Tomorrow" : nextKey,
        nextDayFirstSlot: first,
        nextDayStartTime: startTime,
      };
    }
  }

  return { state: "wrapped" };
}

export interface SlotPostingSummary {
  kind: "present" | "absent" | "not_posted";
  relevantEntries: TodayStatusEntry[];
  summaryText: string;
}

export function evaluateSlotPostingStatus(
  slot: TimetableSlot,
  entries: TodayStatusEntry[] | undefined
): SlotPostingSummary {
  const all = entries || [];
  if (all.length === 0) {
    return { kind: "not_posted", relevantEntries: [], summaryText: "Not Posted" };
  }

  const inSlot = all.filter(
    (e) => e.hour >= slot.period_start && e.hour <= slot.period_end
  );
  const relevant = inSlot.length > 0 ? inSlot : all;
  const summaryText = relevant.map((e) => `H${e.hour} ${e.status}`).join(" · ");
  const hasAbsent = relevant.some((e) => e.status.toUpperCase().startsWith("A"));
  return {
    kind: hasAbsent ? "absent" : "present",
    relevantEntries: relevant,
    summaryText,
  };
}
