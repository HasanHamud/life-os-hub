import i18n from "./i18n";

export type TimesheetPolicy = {
  expectedHoursPerDay: number;
  weekHolidays: number[];
};

export type TimesheetEntry = {
  id: string;
  userId: string;
  date: string;
  startHour: number | null;
  startMinute: number | null;
  endHour: number | null;
  endMinute: number | null;
  breakHours: number | null;
  notes: string;
  transportation: number | null;
};

export type TimesheetVacation = {
  id: string;
  userId: string;
  date: string;
  note: string;
};

export type TimesheetPerson = { id: string; name: string };

export type TimesheetBundle = {
  employees: TimesheetPerson[];
  user: TimesheetPerson;
  policy: TimesheetPolicy;
  vacations: TimesheetVacation[];
  entries: TimesheetEntry[];
};

export type TimesheetDraft = {
  startHour: string;
  startMinute: string;
  endHour: string;
  endMinute: string;
  breakHours: string;
  notes: string;
  transportation: string;
};

export type HourTone = "over" | "under" | "none";
export type DayKind = "work" | "holiday" | "vacation";

export type TimesheetColors = {
  overtime: string;
  under: string;
  contrast: number;
};

export type TimesheetReportRow = {
  date: string;
  displayDate: string;
  dayLabel: string;
  hours: number | null;
  overtime: number | null;
  gap: number;
  notes: string;
  transportation: number | null;
  tone: HourTone;
};

export type TimesheetReport = {
  name: string;
  from: string;
  to: string;
  rows: TimesheetReportRow[];
  worked: number;
  overtime: number;
  transportation: number;
  workingDays: number;
  expectedHours: number;
  hoursPerDay: number;
  totalTone: HourTone;
};

const WEEK = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

export const DEFAULT_TIMESHEET_COLORS: TimesheetColors = {
  overtime: "#16a34a",
  under: "#dc2626",
  contrast: 0.45,
};

export function isoFromDate(date: Date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function daySpan(from: string, to: string) {
  const [fromYear, fromMonth, fromDate] = from.split("-").map(Number);
  const [toYear, toMonth, toDate] = to.split("-").map(Number);
  return Math.round(
    (Date.UTC(toYear, toMonth - 1, toDate) - Date.UTC(fromYear, fromMonth - 1, fromDate)) /
      86400000,
  );
}

export function parseIso(iso: string) {
  const [year, month, date] = iso.split("-").map(Number);
  return new Date(year, month - 1, date);
}

export function monthRange(anchor: Date) {
  const start = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const end = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
  return { from: isoFromDate(start), to: isoFromDate(end) };
}

export function eachIsoDay(from: string, to: string) {
  const days: string[] = [];
  const cursor = parseIso(from);
  const end = parseIso(to);
  while (cursor <= end && days.length <= 366) {
    days.push(isoFromDate(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return days;
}

export function displayDate(iso: string) {
  const [year, month, date] = iso.split("-");
  return `${month}/${date}/${year}`;
}

export function weekdayKey(iso: string) {
  return WEEK[parseIso(iso).getDay()];
}

export function dayKind(
  iso: string,
  policy: TimesheetPolicy,
  vacations: { date: string }[],
): DayKind {
  if (policy.weekHolidays.includes(parseIso(iso).getDay())) return "holiday";
  if (vacations.some((vacation) => vacation.date === iso)) return "vacation";
  return "work";
}

export function roundHours(value: number) {
  return Math.round(value * 100) / 100;
}

export function formatHours(value: number) {
  const rounded = roundHours(value);
  if (Number.isInteger(rounded)) return String(rounded);
  return rounded.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

export function totalHours(
  startHour: number | null,
  endHour: number | null,
  startMinute: number | null = 0,
  endMinute: number | null = 0,
) {
  if (startHour == null || endHour == null) return null;
  const minutes = endHour * 60 + (endMinute ?? 0) - (startHour * 60 + (startMinute ?? 0));
  if (minutes <= 0) return null;
  return roundHours(minutes / 60);
}

export function overtimeHours(hours: number | null, expected: number) {
  if (hours == null) return null;
  const extra = roundHours(hours - expected);
  if (extra > 0) return extra;
  if (extra === 0) return 0;
  return null;
}

export function hourTone(hours: number | null, expected: number, kind: DayKind): HourTone {
  if (hours == null) return "none";
  if (hours > expected) return "over";
  if (kind === "work" && hours < expected) return "under";
  return "none";
}

export function emptyDraft(): TimesheetDraft {
  return {
    startHour: "",
    startMinute: "",
    endHour: "",
    endMinute: "",
    breakHours: "",
    notes: "",
    transportation: "",
  };
}

export function draftFromEntry(entry?: TimesheetEntry): TimesheetDraft {
  if (!entry) return emptyDraft();
  return {
    startHour: entry.startHour == null ? "" : String(entry.startHour),
    startMinute: entry.startHour == null ? "" : String(entry.startMinute ?? 0),
    endHour: entry.endHour == null ? "" : String(entry.endHour),
    endMinute: entry.endHour == null ? "" : String(entry.endMinute ?? 0),
    breakHours: entry.breakHours == null ? "" : formatHours(entry.breakHours),
    notes: entry.notes || "",
    transportation: entry.transportation == null ? "" : formatHours(entry.transportation),
  };
}

export function formatClock(hour: string, minute: string) {
  if (hour === "") return "";
  return `${hour.padStart(2, "0")}:${(minute || "0").padStart(2, "0")}`;
}

export function parseClock(
  value: string,
): { hour: number; minute: number } | "empty" | "bad-hour" | "bad-minute" {
  const text = value.trim();
  if (!text) return "empty";
  const match = text.match(/^(\d{1,2})(?:[:.](\d{1,2}))?$/);
  if (!match) return "bad-hour";
  const hour = Number(match[1]);
  const minute = match[2] == null ? 0 : Number(match[2]);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return "bad-hour";
  if (!Number.isInteger(minute) || minute < 0 || minute > 59) return "bad-minute";
  return { hour, minute };
}

function clockPart(
  hour: string,
  minute: string,
): { hour: number | null; minute: number | null } | "partial" | "bad-hour" | "bad-minute" {
  if (hour === "") {
    if (minute === "" || minute === "0") return { hour: null, minute: null };
    return "partial";
  }
  const parsedHour = Number(hour);
  const parsedMinute = minute === "" ? 0 : Number(minute);
  if (!Number.isInteger(parsedHour) || parsedHour < 0 || parsedHour > 23) return "bad-hour";
  if (!Number.isInteger(parsedMinute) || parsedMinute < 0 || parsedMinute > 59) return "bad-minute";
  return { hour: parsedHour, minute: parsedMinute };
}

type Amount = number | null | "bad" | "partial";

function amount(value: string): Amount {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d+\.$/.test(trimmed)) return "partial";
  if (!/^\d*\.?\d+$/.test(trimmed)) return "bad";
  const number = Number(trimmed);
  if (!Number.isFinite(number) || number < 0) return "bad";
  return roundHours(number);
}

export type DraftAssessment =
  | { state: "wait" }
  | { state: "partial" }
  | { state: "invalid"; error: string }
  | { state: "clear" }
  | {
      state: "save";
      startHour: number | null;
      startMinute: number | null;
      endHour: number | null;
      endMinute: number | null;
      breakHours: number | null;
      notes: string;
      transportation: number | null;
    };

export function assessDraft(draft: TimesheetDraft): DraftAssessment {
  const breakHours = amount(draft.breakHours);
  const transportation = amount(draft.transportation);
  if (breakHours === "partial" || transportation === "partial") return { state: "wait" };
  if (breakHours === "bad") return { state: "invalid", error: "Enter a valid break" };
  if (transportation === "bad")
    return { state: "invalid", error: "Enter a valid transportation amount" };
  const start = clockPart(draft.startHour, draft.startMinute);
  const end = clockPart(draft.endHour, draft.endMinute);
  if (start === "bad-hour" || end === "bad-hour")
    return { state: "invalid", error: "Enter a valid hour" };
  if (start === "bad-minute" || end === "bad-minute")
    return { state: "invalid", error: "Enter a valid minute" };
  if (start === "partial" || end === "partial") return { state: "partial" };
  if ((start.hour == null) !== (end.hour == null)) return { state: "partial" };
  const hours = totalHours(start.hour, end.hour, start.minute, end.minute);
  if (start.hour != null && hours == null)
    return { state: "invalid", error: "End time must be after start time" };
  if (hours == null && breakHours)
    return { state: "invalid", error: "Set both start and end time" };
  if (hours != null && (breakHours || 0) > hours)
    return { state: "invalid", error: "Break cannot be longer than the shift" };
  const notes = draft.notes.trim();
  if (hours == null && !notes && transportation == null && !breakHours) return { state: "clear" };
  return {
    state: "save",
    startHour: start.hour,
    startMinute: start.minute,
    endHour: end.hour,
    endMinute: end.minute,
    breakHours,
    notes,
    transportation,
  };
}

export function entryFromDraft(
  userId: string,
  date: string,
  draft: TimesheetDraft,
): TimesheetEntry | null {
  const assessed = assessDraft(draft);
  if (assessed.state === "clear") return null;
  if (assessed.state !== "save") return null;
  return {
    id: "",
    userId,
    date,
    startHour: assessed.startHour,
    startMinute: assessed.startMinute,
    endHour: assessed.endHour,
    endMinute: assessed.endMinute,
    breakHours: assessed.breakHours,
    notes: assessed.notes,
    transportation: assessed.transportation,
  };
}

function dayLabel(iso: string, policy: TimesheetPolicy, vacations: { date: string }[]) {
  const name = i18n.t(`week.${weekdayKey(iso)}`);
  const kind = dayKind(iso, policy, vacations);
  if (kind === "holiday") return `${name} · ${i18n.t("timesheet.holiday")}`;
  if (kind === "vacation") return `${name} · ${i18n.t("timesheet.vacation")}`;
  return name;
}

export function buildReport(
  name: string,
  from: string,
  to: string,
  policy: TimesheetPolicy,
  vacations: TimesheetVacation[],
  entries: TimesheetEntry[],
): TimesheetReport {
  const byDate = new Map(entries.map((entry) => [entry.date, entry]));
  let worked = 0;
  let overtime = 0;
  let transportation = 0;
  let workingDays = 0;
  const rows = eachIsoDay(from, to).map((date) => {
    const kind = dayKind(date, policy, vacations);
    if (kind === "work") workingDays += 1;
    const entry = byDate.get(date);
    const hours = entry
      ? totalHours(entry.startHour, entry.endHour, entry.startMinute, entry.endMinute)
      : null;
    const expected = kind === "work" ? policy.expectedHoursPerDay : 0;
    const extra = overtimeHours(hours, expected);
    if (hours != null) worked += hours;
    if (extra != null) overtime += extra;
    if (entry?.transportation != null) transportation += entry.transportation;
    return {
      date,
      displayDate: displayDate(date),
      dayLabel: dayLabel(date, policy, vacations),
      hours,
      overtime: extra,
      gap: hours == null ? 0 : Math.abs(roundHours(hours - expected)),
      notes: entry?.notes || "",
      transportation: entry?.transportation ?? null,
      tone: hourTone(hours, expected, kind),
    };
  });
  worked = roundHours(worked);
  overtime = roundHours(overtime);
  transportation = roundHours(transportation);
  const expectedHours = roundHours(workingDays * policy.expectedHoursPerDay);
  const totalTone: HourTone =
    worked > expectedHours ? "over" : worked < expectedHours ? "under" : "none";
  return {
    name,
    from,
    to,
    rows,
    worked,
    overtime,
    transportation,
    workingDays,
    expectedHours,
    hoursPerDay: policy.expectedHoursPerDay,
    totalTone,
  };
}

function csvCell(value: string) {
  if (/[",\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

export function reportToCsv(report: TimesheetReport) {
  const lines = [
    [i18n.t("timesheet.employee"), report.name],
    [
      i18n.t("timesheet.from"),
      displayDate(report.from),
      i18n.t("timesheet.to"),
      displayDate(report.to),
    ],
    [],
    [
      i18n.t("timesheet.date"),
      i18n.t("timesheet.day"),
      i18n.t("timesheet.hoursWorked"),
      i18n.t("timesheet.overtime"),
      i18n.t("timesheet.notes"),
      i18n.t("timesheet.transportation"),
    ],
    ...report.rows.map((row) => [
      row.displayDate,
      row.dayLabel,
      row.hours == null ? "" : formatHours(row.hours),
      row.overtime == null ? "" : formatHours(row.overtime),
      row.notes,
      row.transportation == null ? "" : formatHours(row.transportation),
    ]),
    [],
    [i18n.t("timesheet.totalWorked"), formatHours(report.worked)],
    [i18n.t("timesheet.totalOvertime"), formatHours(report.overtime)],
    [i18n.t("timesheet.totalTransportation"), formatHours(report.transportation)],
    [
      i18n.t("timesheet.expected"),
      formatHours(report.expectedHours),
      i18n.t("timesheet.expectedLine", {
        days: report.workingDays,
        hours: formatHours(report.hoursPerDay),
        total: formatHours(report.expectedHours),
      }),
    ],
  ];
  return lines
    .map((line) => line.map((cell) => csvCell(String(cell ?? ""))).join(","))
    .join("\r\n");
}

export function reportFilename(report: TimesheetReport) {
  const name =
    [...report.name]
      .filter((char) => char.charCodeAt(0) >= 32 && !'<>:"/\\|?*'.includes(char))
      .join("")
      .trim() || "employee";
  return `timesheet-${name}-${displayDate(report.from).replaceAll("/", "-")}-to-${displayDate(report.to).replaceAll("/", "-")}.csv`;
}

function escapeHtml(value: string) {
  return value.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] || char,
  );
}

export function reportToHtml(report: TimesheetReport, colors: TimesheetColors) {
  const paint = (tone: HourTone, amount?: number) => {
    const style = hourStyle(tone, colors, amount);
    if (!style?.backgroundColor) return "";
    return ` style="background:${style.backgroundColor};color:${style.color}"`;
  };
  const cell = (value: string, tone: HourTone = "none", amount?: number) =>
    `<td${paint(tone, amount)}>${escapeHtml(value)}</td>`;
  const rows = report.rows
    .map(
      (row) => `<tr>
    ${cell(row.displayDate)}
    ${cell(row.dayLabel)}
    ${cell(row.hours == null ? "" : formatHours(row.hours), row.tone, row.gap)}
    ${cell(
      row.overtime == null ? "" : formatHours(row.overtime),
      row.overtime ? "over" : row.tone === "under" ? "under" : "none",
      row.overtime || row.gap,
    )}
    ${cell(row.notes)}
    ${cell(row.transportation == null ? "" : formatHours(row.transportation))}
  </tr>`,
    )
    .join("");
  const expected = i18n.t("timesheet.expectedLine", {
    days: report.workingDays,
    hours: formatHours(report.hoursPerDay),
    total: formatHours(report.expectedHours),
  });
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>${escapeHtml(report.name)}</title>
<style>
  body { font-family: Georgia, "Times New Roman", serif; color: #1c1917; margin: 32px; }
  h1 { font-size: 22px; margin: 0 0 4px; }
  p { margin: 0 0 16px; color: #57534e; }
  table { border-collapse: collapse; width: 100%; font-size: 13px; }
  th, td { border: 1px solid #d6d3d1; padding: 6px 8px; text-align: left; vertical-align: top; }
  th { background: #f5f5f4; }
  tfoot td { font-weight: 600; }
</style>
</head>
<body>
  <h1>${escapeHtml(report.name)}</h1>
  <p>${escapeHtml(displayDate(report.from))} – ${escapeHtml(displayDate(report.to))}</p>
  <table>
    <thead>
      <tr>
        <th>${escapeHtml(i18n.t("timesheet.date"))}</th>
        <th>${escapeHtml(i18n.t("timesheet.day"))}</th>
        <th>${escapeHtml(i18n.t("timesheet.hoursWorked"))}</th>
        <th>${escapeHtml(i18n.t("timesheet.overtime"))}</th>
        <th>${escapeHtml(i18n.t("timesheet.notes"))}</th>
        <th>${escapeHtml(i18n.t("timesheet.transportation"))}</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
    <tfoot>
      <tr>
        <td colspan="2">${escapeHtml(i18n.t("timesheet.totalWorked"))}</td>
        ${cell(formatHours(report.worked), report.totalTone, Math.abs(report.worked - report.expectedHours))}
        ${cell(report.overtime ? formatHours(report.overtime) : "", report.overtime ? "over" : "none", report.overtime)}
        <td></td>
        ${cell(formatHours(report.transportation))}
      </tr>
      <tr><td colspan="6">${escapeHtml(expected)}</td></tr>
    </tfoot>
  </table>
</body>
</html>`;
}

const COLOR_PREFIX = "life-os-timesheet-colors:";

function isHex(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value);
}

export function loadTimesheetColors(userId: string): TimesheetColors {
  try {
    const raw = localStorage.getItem(COLOR_PREFIX + userId);
    if (!raw) return DEFAULT_TIMESHEET_COLORS;
    const parsed = JSON.parse(raw) as Partial<TimesheetColors>;
    const contrast = Number(parsed.contrast);
    return {
      overtime: isHex(parsed.overtime) ? parsed.overtime : DEFAULT_TIMESHEET_COLORS.overtime,
      under: isHex(parsed.under) ? parsed.under : DEFAULT_TIMESHEET_COLORS.under,
      contrast: Number.isFinite(contrast)
        ? Math.min(1, Math.max(0.15, contrast))
        : DEFAULT_TIMESHEET_COLORS.contrast,
    };
  } catch {
    return DEFAULT_TIMESHEET_COLORS;
  }
}

export function saveTimesheetColors(userId: string, colors: TimesheetColors) {
  localStorage.setItem(COLOR_PREFIX + userId, JSON.stringify(colors));
}

const RANGE_PREFIX = "life-os-timesheet-export-range:";

export type TimesheetExportRange = { from: string; to: string };

function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

export function usableExportRange(from: unknown, to: unknown): TimesheetExportRange | null {
  if (!isIsoDate(from) || !isIsoDate(to)) return null;
  if (to < from || daySpan(from, to) > 366) return null;
  return { from, to };
}

export function loadTimesheetExportRange(userId: string): TimesheetExportRange | null {
  try {
    const raw = localStorage.getItem(RANGE_PREFIX + userId);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TimesheetExportRange>;
    return usableExportRange(parsed.from, parsed.to);
  } catch {
    return null;
  }
}

export function saveTimesheetExportRange(userId: string, range: TimesheetExportRange) {
  const usable = usableExportRange(range.from, range.to);
  if (!usable) return;
  localStorage.setItem(RANGE_PREFIX + userId, JSON.stringify(usable));
}

export function clearTimesheetExportRange(userId: string) {
  localStorage.removeItem(RANGE_PREFIX + userId);
}

export function hexToRgba(hex: string, alpha: number) {
  const value = hex.replace("#", "");
  const number = Number.parseInt(value, 16);
  const red = (number >> 16) & 255;
  const green = (number >> 8) & 255;
  const blue = number & 255;
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

function tintStrength(amount: number) {
  const gap = Math.min(3, Math.max(0, amount));
  return 0.45 + (gap / 3) * 0.55;
}

export function hourStyle(
  tone: HourTone,
  colors: TimesheetColors,
  amount?: number,
): { backgroundColor: string; color: string } | undefined {
  if (tone === "none") return undefined;
  const hex = tone === "over" ? colors.overtime : colors.under;
  const alpha = Math.min(1, colors.contrast * (amount == null ? 1 : tintStrength(amount)));
  return {
    backgroundColor: hexToRgba(hex, alpha),
    color: hex,
  };
}

async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: "include",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401 && window.__lifeOsSignedIn) {
    window.__lifeOsSignedIn = false;
    location.reload();
  }
  const text = await res.text();
  let data: { error?: string } | undefined;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    data = undefined;
  }
  if (!res.ok) throw new Error(data?.error || "Request failed");
  return data as T;
}

export function fetchTimesheet(from: string, to: string, userId?: string) {
  const query = new URLSearchParams({ from, to });
  if (userId) query.set("userId", userId);
  return api<TimesheetBundle>("GET", `/api/timesheet?${query.toString()}`);
}

export function saveTimesheetPolicy(policy: TimesheetPolicy) {
  return api<TimesheetPolicy>("PUT", "/api/timesheet/policy", policy);
}

export function saveTimesheetEntry(body: {
  userId: string;
  date: string;
  startHour: number | null;
  startMinute: number | null;
  endHour: number | null;
  endMinute: number | null;
  breakHours: number | null;
  notes: string;
  transportation: number | null;
}) {
  return api<TimesheetEntry | { deleted: true; userId: string; date: string }>(
    "PUT",
    "/api/timesheet/entries",
    body,
  );
}

export function addTimesheetVacation(body: { userId: string; date: string; note?: string }) {
  return api<TimesheetVacation>("POST", "/api/timesheet/vacations", body);
}

export function deleteTimesheetVacation(id: string) {
  return api<{ ok: true }>("DELETE", `/api/timesheet/vacations/${encodeURIComponent(id)}`);
}
