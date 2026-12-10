import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { addMonths } from "date-fns";
import { ChevronLeft, ChevronRight, Download, Palette, Printer } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { PageContainer, PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import i18n from "@/core/i18n";
import { translateError } from "@/core/locale";
import { authState, subscribeAuth } from "@/core/session";
import { formatWhen } from "@/core/utils";
import { cn } from "@/lib/utils";
import {
  addTimesheetVacation,
  assessDraft,
  buildReport,
  dayKind,
  daySpan,
  deleteTimesheetVacation,
  displayDate,
  draftFromEntry,
  eachIsoDay,
  emptyDraft,
  fetchTimesheet,
  formatClock,
  formatHours,
  hourStyle,
  clearTimesheetExportRange,
  loadTimesheetColors,
  loadTimesheetExportRange,
  monthRange,
  parseClock,
  reportFilename,
  reportToCsv,
  reportToHtml,
  saveTimesheetColors,
  saveTimesheetExportRange,
  saveTimesheetEntry,
  saveTimesheetPolicy,
  totalHours,
  usableExportRange,
  weekdayKey,
  DEFAULT_TIMESHEET_COLORS,
  type TimesheetBundle,
  type TimesheetColors,
  type TimesheetDraft,
  type TimesheetEntry,
  type TimesheetPolicy,
  type TimesheetReport,
  type TimesheetVacation,
} from "@/core/timesheet";

const WEEK_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
const FIELD =
  "h-8 rounded-md border border-input bg-transparent px-2 text-sm tabular-nums shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

export const Route = createFileRoute("/timesheet")({
  head: () => ({ meta: [{ title: i18n.t("meta.timesheet") }] }),
  component: TimesheetPage,
});

function draftTransport(value: string) {
  const trimmed = value.trim();
  if (!/^\d*\.?\d+$/.test(trimmed)) return null;
  const number = Number(trimmed);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function liveEntry(userId: string, date: string, draft: TimesheetDraft): TimesheetEntry | null {
  const start = draft.startHour === "" ? null : Number(draft.startHour);
  const end = draft.endHour === "" ? null : Number(draft.endHour);
  const startMinute = draft.startMinute === "" ? 0 : Number(draft.startMinute);
  const endMinute = draft.endMinute === "" ? 0 : Number(draft.endMinute);
  const hours = totalHours(start, end, startMinute, endMinute);
  const transportation = draftTransport(draft.transportation);
  const notes = draft.notes.trim();
  if (hours == null && transportation == null && !notes) return null;
  return {
    id: "",
    userId,
    date,
    startHour: hours == null ? null : start,
    startMinute: hours == null ? null : startMinute,
    endHour: hours == null ? null : end,
    endMinute: hours == null ? null : endMinute,
    breakHours: 0,
    notes,
    transportation,
  };
}

function TimesheetPage() {
  const { t, i18n: intl } = useTranslation();
  const me = useSyncExternalStore(subscribeAuth, () => authState().user);
  const [month, setMonth] = useState(() => new Date());
  const [pickedId, setPickedId] = useState<string | undefined>();
  const [bundle, setBundle] = useState<TimesheetBundle | null>(null);
  const [drafts, setDrafts] = useState<Record<string, TimesheetDraft>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [colors, setColors] = useState<TimesheetColors>(DEFAULT_TIMESHEET_COLORS);
  const [hoursPerDay, setHoursPerDay] = useState("8");
  const [vacationDate, setVacationDate] = useState("");
  const [vacationNote, setVacationNote] = useState("");
  const [removing, setRemoving] = useState<TimesheetVacation | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const timers = useRef<Record<string, number>>({});
  const bundleRef = useRef(bundle);
  const draftsRef = useRef(drafts);
  bundleRef.current = bundle;
  draftsRef.current = drafts;
  const range = monthRange(month);

  useEffect(() => {
    if (me?.id) setColors(loadTimesheetColors(me.id));
  }, [me?.id]);

  useEffect(() => {
    let cancel = false;
    setLoading(true);
    setLoadError("");
    fetchTimesheet(range.from, range.to, pickedId)
      .then((data) => {
        if (cancel) return;
        setBundle(data);
        setHoursPerDay(formatHours(data.policy.expectedHoursPerDay));
        const byDate = new Map(data.entries.map((entry) => [entry.date, entry]));
        const next: Record<string, TimesheetDraft> = {};
        for (const date of eachIsoDay(range.from, range.to)) {
          next[date] = draftFromEntry(byDate.get(date));
        }
        setDrafts(next);
      })
      .catch((err: unknown) => {
        if (!cancel)
          setLoadError(translateError(err instanceof Error ? err.message : "Request failed"));
      })
      .finally(() => {
        if (!cancel) setLoading(false);
      });
    return () => {
      cancel = true;
    };
  }, [range.from, range.to, pickedId]);

  useEffect(
    () => () => {
      for (const timer of Object.values(timers.current)) window.clearTimeout(timer);
    },
    [],
  );

  const report = useMemo(() => {
    if (!bundle) return null;
    void intl.language;
    const entries = eachIsoDay(range.from, range.to)
      .map((date) => liveEntry(bundle.user.id, date, drafts[date] ?? emptyDraft()))
      .filter((entry): entry is TimesheetEntry => !!entry);
    return buildReport(
      bundle.user.name,
      range.from,
      range.to,
      bundle.policy,
      bundle.vacations,
      entries,
    );
  }, [bundle, drafts, range.from, range.to, intl.language]);

  function updateColors(next: TimesheetColors) {
    setColors(next);
    if (me?.id) saveTimesheetColors(me.id, next);
  }

  function updateDraft(date: string, patch: Partial<TimesheetDraft>) {
    const userId = bundleRef.current?.user.id;
    if (!userId) return;
    setDrafts((current) => {
      const nextDraft = { ...(current[date] ?? emptyDraft()), ...patch };
      const next = { ...current, [date]: nextDraft };
      draftsRef.current = next;
      window.clearTimeout(timers.current[date]);
      timers.current[date] = window.setTimeout(() => {
        void persist(userId, date, nextDraft);
      }, 450);
      return next;
    });
  }

  async function persist(userId: string, date: string, draft: TimesheetDraft) {
    const current = bundleRef.current;
    const kind = current ? dayKind(date, current.policy, current.vacations) : "work";
    const assessed = assessDraft(draft);
    if (assessed.state === "wait" || assessed.state === "partial") return;
    if (assessed.state === "invalid") {
      toast.error(translateError(assessed.error));
      return;
    }
    if (assessed.state === "save" && draft.breakHours === "" && kind === "work") {
      const hours = totalHours(
        assessed.startHour,
        assessed.endHour,
        assessed.startMinute,
        assessed.endMinute,
      );
      if (hours != null && hours < 1) {
        toast.error(translateError("Break cannot be longer than the shift"));
        return;
      }
    }
    const breakHours =
      assessed.state === "clear" || draft.breakHours === "" ? null : assessed.breakHours;
    try {
      const saved = await saveTimesheetEntry({
        userId,
        date,
        startHour: assessed.state === "clear" ? null : assessed.startHour,
        startMinute: assessed.state === "clear" ? null : assessed.startMinute,
        endHour: assessed.state === "clear" ? null : assessed.endHour,
        endMinute: assessed.state === "clear" ? null : assessed.endMinute,
        breakHours,
        notes: assessed.state === "clear" ? "" : assessed.notes,
        transportation: assessed.state === "clear" ? null : assessed.transportation,
      });
      setBundle((prev) => {
        if (!prev || prev.user.id !== userId) return prev;
        const entries = prev.entries.filter((entry) => entry.date !== date);
        if ("deleted" in saved) return { ...prev, entries };
        return { ...prev, entries: [...entries, saved] };
      });
    } catch (err) {
      toast.error(translateError(err instanceof Error ? err.message : "Request failed"));
    }
  }

  function leaveRow(date: string) {
    const draft = draftsRef.current[date] ?? emptyDraft();
    if (assessDraft(draft).state === "partial")
      toast.error(translateError("Set both start and end time"));
  }

  async function commitPolicy(policy: TimesheetPolicy) {
    try {
      const saved = await saveTimesheetPolicy(policy);
      setBundle((prev) => (prev ? { ...prev, policy: saved } : prev));
      setHoursPerDay(formatHours(saved.expectedHoursPerDay));
    } catch (err) {
      toast.error(translateError(err instanceof Error ? err.message : "Request failed"));
      if (bundle) setHoursPerDay(formatHours(bundle.policy.expectedHoursPerDay));
    }
  }

  function commitHours() {
    if (!bundle || me?.role !== "admin") return;
    const hours = Number(hoursPerDay);
    if (!Number.isFinite(hours) || hours <= 0 || hours > 24) {
      toast.error(translateError("Enter the hours per day"));
      setHoursPerDay(formatHours(bundle.policy.expectedHoursPerDay));
      return;
    }
    if (hours === bundle.policy.expectedHoursPerDay) return;
    void commitPolicy({ ...bundle.policy, expectedHoursPerDay: hours });
  }

  function toggleHoliday(day: number) {
    if (!bundle) return;
    const weekHolidays = bundle.policy.weekHolidays.includes(day)
      ? bundle.policy.weekHolidays.filter((item) => item !== day)
      : [...bundle.policy.weekHolidays, day].sort((a, b) => a - b);
    void commitPolicy({ ...bundle.policy, weekHolidays });
  }

  async function addVacation() {
    if (!bundle || !vacationDate) return;
    try {
      const vacation = await addTimesheetVacation({
        userId: bundle.user.id,
        date: vacationDate,
        note: vacationNote,
      });
      setVacationNote("");
      if (vacation.date >= range.from && vacation.date <= range.to) {
        setBundle((prev) =>
          prev
            ? {
                ...prev,
                vacations: [
                  ...prev.vacations.filter((item) => item.date !== vacation.date),
                  vacation,
                ].sort((a, b) => a.date.localeCompare(b.date)),
              }
            : prev,
        );
      } else {
        toast.success(t("timesheet.vacationSaved"));
      }
    } catch (err) {
      toast.error(translateError(err instanceof Error ? err.message : "Request failed"));
    }
  }

  async function removeVacation(id: string) {
    try {
      await deleteTimesheetVacation(id);
      setBundle((prev) =>
        prev ? { ...prev, vacations: prev.vacations.filter((item) => item.id !== id) } : prev,
      );
      setRemoving(null);
    } catch (err) {
      toast.error(translateError(err instanceof Error ? err.message : "Request failed"));
    }
  }

  const days = eachIsoDay(range.from, range.to);

  return (
    <PageContainer className="max-w-[88rem]">
      <PageHeader
        title={t("timesheet.title")}
        description={
          bundle ? t("timesheet.forName", { name: bundle.user.name }) : t("timesheet.description")
        }
        actions={
          <div className="flex items-center gap-2">
            <ColorsControl colors={colors} onChange={updateColors} />
            <Button
              type="button"
              variant="outline"
              onClick={() => setExportOpen(true)}
              disabled={!bundle}
            >
              {t("common.export")}
            </Button>
          </div>
        }
      />

      {loadError && (
        <p className="mb-4 text-sm text-destructive" role="alert">
          {loadError}
        </p>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="icon"
          onClick={() => setMonth((current) => addMonths(current, -1))}
          aria-label={t("timesheet.previousMonth")}
        >
          <ChevronLeft className="h-4 w-4 rtl:rotate-180" />
        </Button>
        <div className="min-w-36 text-center text-sm font-medium">
          {formatWhen(month, "MMMM yyyy")}
        </div>
        <Button
          type="button"
          variant="outline"
          size="icon"
          onClick={() => setMonth((current) => addMonths(current, 1))}
          aria-label={t("timesheet.nextMonth")}
        >
          <ChevronRight className="h-4 w-4 rtl:rotate-180" />
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setMonth(new Date())}>
          {t("common.today")}
        </Button>
        {me?.role === "admin" && bundle && bundle.employees.length > 0 && (
          <div className="ms-auto w-56">
            <Label className="sr-only">{t("timesheet.employee")}</Label>
            <Select value={bundle.user.id} onValueChange={setPickedId}>
              <SelectTrigger aria-label={t("timesheet.employee")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {bundle.employees.map((person) => (
                  <SelectItem key={person.id} value={person.id}>
                    {person.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>

      {bundle && me?.role === "admin" && (
        <section className="mb-4 rounded-xl border bg-card p-4">
          <div className="grid gap-4 lg:grid-cols-[12rem_1fr]">
            <div>
              <Label htmlFor="hours-per-day">{t("timesheet.hoursPerDay")}</Label>
              <Input
                id="hours-per-day"
                className="mt-1.5"
                inputMode="decimal"
                value={hoursPerDay}
                onChange={(event) => setHoursPerDay(event.target.value)}
                onBlur={commitHours}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
              />
            </div>
            <div>
              <div className="text-sm font-medium">{t("timesheet.weeklyHolidays")}</div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {WEEK_KEYS.map((key, index) => {
                  const on = bundle.policy.weekHolidays.includes(index);
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={on}
                      onClick={() => toggleHoliday(index)}
                      className={cn(
                        "rounded-md border px-2.5 py-1 text-xs",
                        on
                          ? "border-primary bg-primary/10 text-foreground"
                          : "border-border text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {t(`week.${key}`)}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
          <div className="mt-4">
            <div className="text-sm font-medium">{t("timesheet.vacations")}</div>
            <div className="mt-1.5 flex flex-wrap items-end gap-2">
              <div>
                <Label htmlFor="vacation-date" className="sr-only">
                  {t("common.date")}
                </Label>
                <Input
                  id="vacation-date"
                  type="date"
                  value={vacationDate}
                  onChange={(event) => setVacationDate(event.target.value)}
                />
              </div>
              <div className="min-w-48 flex-1">
                <Label htmlFor="vacation-note" className="sr-only">
                  {t("timesheet.vacationNote")}
                </Label>
                <Input
                  id="vacation-note"
                  value={vacationNote}
                  placeholder={t("timesheet.vacationNote")}
                  onChange={(event) => setVacationNote(event.target.value)}
                />
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  void addVacation();
                }}
                disabled={!vacationDate}
              >
                {t("timesheet.addVacation")}
              </Button>
            </div>
            {bundle.vacations.length === 0 ? (
              <p className="mt-2 text-xs text-muted-foreground">{t("timesheet.noVacations")}</p>
            ) : (
              <ul className="mt-2 space-y-1">
                {bundle.vacations.map((vacation) => (
                  <li key={vacation.id} className="flex items-center gap-2 text-sm">
                    <span className="tabular-nums">{displayDate(vacation.date)}</span>
                    {vacation.note && (
                      <span className="text-muted-foreground">{vacation.note}</span>
                    )}
                    <button
                      type="button"
                      className="text-xs text-muted-foreground hover:text-destructive"
                      onClick={() => setRemoving(vacation)}
                    >
                      {t("timesheet.remove")}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <AlertDialog
              open={removing != null}
              onOpenChange={(open) => {
                if (!open) setRemoving(null);
              }}
            >
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>
                    {t("timesheet.confirmRemoveVacation", {
                      date: removing ? displayDate(removing.date) : "",
                    })}
                  </AlertDialogTitle>
                  <AlertDialogDescription>
                    {t("timesheet.confirmRemoveVacationBody")}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
                  <AlertDialogAction
                    className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                    onClick={(event) => {
                      event.preventDefault();
                      if (removing) void removeVacation(removing.id);
                    }}
                  >
                    {t("timesheet.remove")}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </section>
      )}

      {report && (
        <p className="mb-3 text-sm text-muted-foreground">
          {t("timesheet.expectedLine", {
            days: report.workingDays,
            hours: formatHours(report.hoursPerDay),
            total: formatHours(report.expectedHours),
          })}
        </p>
      )}

      {loading && !bundle ? (
        <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
      ) : (
        bundle &&
        report && (
          <div className={cn(loading && "opacity-60")}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("timesheet.date")}</TableHead>
                  <TableHead>{t("timesheet.day")}</TableHead>
                  <TableHead>{t("timesheet.start")}</TableHead>
                  <TableHead>{t("timesheet.end")}</TableHead>
                  <TableHead>{t("timesheet.break")}</TableHead>
                  <TableHead>{t("timesheet.total")}</TableHead>
                  <TableHead>{t("timesheet.overtime")}</TableHead>
                  <TableHead>{t("timesheet.notes")}</TableHead>
                  <TableHead>{t("timesheet.transportation")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {days.map((date) => {
                  const draft = drafts[date] ?? emptyDraft();
                  const kind = dayKind(date, bundle.policy, bundle.vacations);
                  const row = report.rows.find((item) => item.date === date);
                  return (
                    <TableRow
                      key={date}
                      className={cn(kind !== "work" && "bg-muted/40")}
                      onBlur={(event) => {
                        const next = event.relatedTarget;
                        if (next instanceof Node && event.currentTarget.contains(next)) return;
                        leaveRow(date);
                      }}
                    >
                      <TableCell className="whitespace-nowrap tabular-nums">
                        {displayDate(date)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {t(`week.${weekdayKey(date)}`)}
                        {kind !== "work" && (
                          <span className="text-xs text-muted-foreground">
                            {" · "}
                            {kind === "holiday" ? t("timesheet.holiday") : t("timesheet.vacation")}
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        <TimeSelect
                          label={`${t("timesheet.start")} ${displayDate(date)}`}
                          hour={draft.startHour}
                          minute={draft.startMinute}
                          onChange={(startHour, startMinute) =>
                            updateDraft(date, { startHour, startMinute })
                          }
                        />
                      </TableCell>
                      <TableCell>
                        <TimeSelect
                          label={`${t("timesheet.end")} ${displayDate(date)}`}
                          hour={draft.endHour}
                          minute={draft.endMinute}
                          onChange={(endHour, endMinute) =>
                            updateDraft(date, { endHour, endMinute })
                          }
                        />
                      </TableCell>
                      <TableCell>
                        <input
                          className={cn(FIELD, "w-20")}
                          inputMode="decimal"
                          aria-label={`${t("timesheet.break")} ${displayDate(date)}`}
                          value={
                            draft.breakHours !== "" ? draft.breakHours : kind === "work" ? "1" : ""
                          }
                          onChange={(event) =>
                            updateDraft(date, { breakHours: event.target.value })
                          }
                        />
                      </TableCell>
                      <TableCell
                        style={hourStyle(row?.tone ?? "none", colors, row?.gap)}
                        className="tabular-nums"
                      >
                        {row?.hours == null ? "" : formatHours(row.hours)}
                      </TableCell>
                      <TableCell
                        style={hourStyle(
                          row?.overtime ? "over" : row?.tone === "under" ? "under" : "none",
                          colors,
                          row?.overtime || row?.gap,
                        )}
                        className="tabular-nums"
                      >
                        {row?.overtime == null ? "" : formatHours(row.overtime)}
                      </TableCell>
                      <TableCell>
                        <input
                          className={cn(FIELD, "w-44")}
                          aria-label={`${t("timesheet.notes")} ${displayDate(date)}`}
                          value={draft.notes}
                          onChange={(event) => updateDraft(date, { notes: event.target.value })}
                        />
                      </TableCell>
                      <TableCell>
                        <input
                          className={cn(FIELD, "w-24")}
                          inputMode="decimal"
                          aria-label={`${t("timesheet.transportation")} ${displayDate(date)}`}
                          value={draft.transportation}
                          onChange={(event) =>
                            updateDraft(date, { transportation: event.target.value })
                          }
                        />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={5}>{t("timesheet.totalWorked")}</TableCell>
                  <TableCell
                    style={hourStyle(
                      report.totalTone,
                      colors,
                      Math.abs(report.worked - report.expectedHours),
                    )}
                    className="tabular-nums"
                  >
                    {formatHours(report.worked)}
                  </TableCell>
                  <TableCell
                    style={hourStyle(report.overtime ? "over" : "none", colors, report.overtime)}
                    className="tabular-nums"
                  >
                    {formatHours(report.overtime)}
                  </TableCell>
                  <TableCell />
                  <TableCell className="tabular-nums">
                    {formatHours(report.transportation)}
                  </TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </div>
        )
      )}

      {bundle && (
        <ExportDialog
          open={exportOpen}
          onOpenChange={setExportOpen}
          userId={bundle.user.id}
          userName={bundle.user.name}
          viewerId={me?.id ?? ""}
          initialFrom={range.from}
          initialTo={range.to}
          colors={colors}
        />
      )}
    </PageContainer>
  );
}

function TimeSelect({
  label,
  hour,
  minute,
  onChange,
}: {
  label: string;
  hour: string;
  minute: string;
  onChange: (hour: string, minute: string) => void;
}) {
  const shown = formatClock(hour, minute);
  const [text, setText] = useState(shown);
  const focused = useRef(false);

  useEffect(() => {
    if (!focused.current) setText(shown);
  }, [shown]);

  function commit() {
    focused.current = false;
    const parsed = parseClock(text);
    if (parsed === "empty") {
      if (hour !== "" || minute !== "") onChange("", "");
      setText("");
      return;
    }
    if (parsed === "bad-hour" || parsed === "bad-minute") {
      toast.error(
        translateError(parsed === "bad-minute" ? "Enter a valid minute" : "Enter a valid hour"),
      );
      setText(shown);
      return;
    }
    const nextHour = String(parsed.hour);
    const nextMinute = String(parsed.minute);
    if (nextHour !== hour || nextMinute !== (minute || "0")) onChange(nextHour, nextMinute);
    setText(formatClock(nextHour, nextMinute));
  }

  return (
    <input
      className={cn(FIELD, "w-[5.25rem] text-center")}
      aria-label={label}
      value={text}
      onFocus={() => {
        focused.current = true;
      }}
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
    />
  );
}

function ColorsControl({
  colors,
  onChange,
}: {
  colors: TimesheetColors;
  onChange: (colors: TimesheetColors) => void;
}) {
  const { t } = useTranslation();
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm">
          <Palette className="h-4 w-4" />
          {t("timesheet.colors")}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72">
        <div className="space-y-3">
          <ColorField
            label={t("timesheet.overtimeColor")}
            value={colors.overtime}
            onChange={(overtime) => onChange({ ...colors, overtime })}
          />
          <ColorField
            label={t("timesheet.underColor")}
            value={colors.under}
            onChange={(under) => onChange({ ...colors, under })}
          />
          <div>
            <div className="mb-1 flex items-center justify-between text-xs">
              <span>{t("timesheet.contrast")}</span>
              <span className="tabular-nums text-muted-foreground">
                {Math.round(colors.contrast * 100)}
              </span>
            </div>
            <input
              type="range"
              min={15}
              max={100}
              value={Math.round(colors.contrast * 100)}
              aria-label={t("timesheet.contrast")}
              onChange={(event) =>
                onChange({ ...colors, contrast: Number(event.target.value) / 100 })
              }
              className="w-full"
            />
          </div>
          <div className="flex gap-2 text-xs">
            <span className="rounded px-2 py-1 tabular-nums" style={hourStyle("over", colors)}>
              8
            </span>
            <span className="rounded px-2 py-1 tabular-nums" style={hourStyle("under", colors)}>
              6
            </span>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function ColorField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-3 text-sm">
      <span>{label}</span>
      <input
        type="color"
        value={value}
        aria-label={label}
        onChange={(event) => onChange(event.target.value)}
        className="h-8 w-12 cursor-pointer rounded border border-input bg-transparent"
      />
    </label>
  );
}

function ExportDialog({
  open,
  onOpenChange,
  userId,
  userName,
  viewerId,
  initialFrom,
  initialTo,
  colors,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userId: string;
  userName: string;
  viewerId: string;
  initialFrom: string;
  initialTo: string;
  colors: TimesheetColors;
}) {
  const { t } = useTranslation();
  const [from, setFrom] = useState(initialFrom);
  const [to, setTo] = useState(initialTo);
  const [hasDefault, setHasDefault] = useState(false);
  const [report, setReport] = useState<TimesheetReport | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const saved = viewerId ? loadTimesheetExportRange(viewerId) : null;
    setFrom(saved?.from ?? initialFrom);
    setTo(saved?.to ?? initialTo);
    setHasDefault(saved != null);
    setReport(null);
  }, [open, initialFrom, initialTo, viewerId]);

  function rangeError() {
    if (usableExportRange(from, to)) return "";
    if (from && to && to < from) return "The end date is before the start date";
    if (from && to && daySpan(from, to) > 366) return "Pick a shorter range";
    return "Pick a valid date";
  }

  function setDefault() {
    const error = rangeError();
    if (error) {
      toast.error(translateError(error));
      return;
    }
    if (!viewerId) return;
    saveTimesheetExportRange(viewerId, { from, to });
    setHasDefault(true);
    toast.success(t("timesheet.defaultSaved"));
  }

  function clearDefault() {
    if (viewerId) clearTimesheetExportRange(viewerId);
    setHasDefault(false);
    toast.success(t("timesheet.defaultCleared"));
  }

  async function preview() {
    const error = rangeError();
    if (error) {
      toast.error(translateError(error));
      return;
    }
    setBusy(true);
    try {
      const data = await fetchTimesheet(from, to, userId);
      setReport(
        buildReport(
          data.user.name || userName,
          from,
          to,
          data.policy,
          data.vacations,
          data.entries,
        ),
      );
    } catch (err) {
      toast.error(translateError(err instanceof Error ? err.message : "Request failed"));
    } finally {
      setBusy(false);
    }
  }

  function download() {
    if (!report) return;
    const blob = new Blob([`\uFEFF${reportToCsv(report)}`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = reportFilename(report);
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success(t("timesheet.exported"));
  }

  function printReport() {
    if (!report) return;
    const popup = window.open("", "_blank");
    if (!popup) {
      toast.error(t("timesheet.printBlocked"));
      return;
    }
    popup.document.write(reportToHtml(report, colors));
    popup.document.close();
    try {
      popup.opener = null;
    } catch {
      /* Some browsers refuse to clear opener. The report is already written. */
    }
    popup.focus();
    popup.print();
  }

  const expected = report
    ? t("timesheet.expectedLine", {
        days: report.workingDays,
        hours: formatHours(report.hoursPerDay),
        total: formatHours(report.expectedHours),
      })
    : "";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-5xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("timesheet.exportTitle")}</DialogTitle>
          <DialogDescription>
            {userName}. {t("timesheet.exportHelp")}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <Label htmlFor="export-from">{t("timesheet.from")}</Label>
            <Input
              id="export-from"
              type="date"
              className="mt-1.5"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="export-to">{t("timesheet.to")}</Label>
            <Input
              id="export-to"
              type="date"
              className="mt-1.5"
              value={to}
              onChange={(event) => setTo(event.target.value)}
            />
          </div>
          <Button type="button" variant="outline" onClick={setDefault}>
            {t("timesheet.setDefault")}
          </Button>
          {hasDefault && (
            <Button type="button" variant="ghost" onClick={clearDefault}>
              {t("timesheet.clearDefault")}
            </Button>
          )}
          <Button
            type="button"
            onClick={() => {
              void preview();
            }}
            disabled={busy}
          >
            {t("timesheet.preview")}
          </Button>
          <Button type="button" variant="outline" onClick={download} disabled={!report}>
            <Download className="h-4 w-4" />
            {t("timesheet.download")}
          </Button>
          <Button type="button" variant="outline" onClick={printReport} disabled={!report}>
            <Printer className="h-4 w-4" />
            {t("timesheet.print")}
          </Button>
        </div>
        {!report ? (
          <p className="text-sm text-muted-foreground">{t("timesheet.previewEmpty")}</p>
        ) : (
          <div>
            <p className="mb-2 text-sm text-muted-foreground">{expected}</p>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("timesheet.date")}</TableHead>
                  <TableHead>{t("timesheet.day")}</TableHead>
                  <TableHead>{t("timesheet.hoursWorked")}</TableHead>
                  <TableHead>{t("timesheet.overtime")}</TableHead>
                  <TableHead>{t("timesheet.notes")}</TableHead>
                  <TableHead>{t("timesheet.transportation")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {report.rows.map((row) => (
                  <TableRow key={row.date}>
                    <TableCell className="whitespace-nowrap tabular-nums">
                      {row.displayDate}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{row.dayLabel}</TableCell>
                    <TableCell
                      style={hourStyle(row.tone, colors, row.gap)}
                      className="tabular-nums"
                    >
                      {row.hours == null ? "" : formatHours(row.hours)}
                    </TableCell>
                    <TableCell
                      style={hourStyle(
                        row.overtime ? "over" : row.tone === "under" ? "under" : "none",
                        colors,
                        row.overtime || row.gap,
                      )}
                      className="tabular-nums"
                    >
                      {row.overtime == null ? "" : formatHours(row.overtime)}
                    </TableCell>
                    <TableCell>{row.notes}</TableCell>
                    <TableCell className="tabular-nums">
                      {row.transportation == null ? "" : formatHours(row.transportation)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={2}>{t("timesheet.totalWorked")}</TableCell>
                  <TableCell
                    style={hourStyle(
                      report.totalTone,
                      colors,
                      Math.abs(report.worked - report.expectedHours),
                    )}
                    className="tabular-nums"
                  >
                    {formatHours(report.worked)}
                  </TableCell>
                  <TableCell
                    style={hourStyle(report.overtime ? "over" : "none", colors, report.overtime)}
                    className="tabular-nums"
                  >
                    {formatHours(report.overtime)}
                  </TableCell>
                  <TableCell />
                  <TableCell className="tabular-nums">
                    {formatHours(report.transportation)}
                  </TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
