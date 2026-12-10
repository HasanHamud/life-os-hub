import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useStore } from "@/core/store";
import { useLearnStore } from "@/core/learn-store";
import { PageContainer, PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  startOfMonth, endOfMonth, startOfWeek, endOfWeek, eachDayOfInterval, addMonths, addDays,
  format, isToday, isSameMonth, isSameDay, startOfDay, endOfDay,
} from "date-fns";
import { ChevronLeft, ChevronRight, Pencil, CalendarOff, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import type { Task } from "@/core/types";
import { fmt, formatWhen } from "@/core/utils";
import { useTranslation } from "react-i18next";
import i18n from "@/core/i18n";

export const Route = createFileRoute("/calendar")({
  head: () => ({
    meta: [
      { title: i18n.t("meta.calendar") },
      { name: "description", content: "Month, week and day views with task deadlines." },
    ],
  }),
  component: CalendarPage,
});

type View = "month" | "week" | "day";

function CalendarPage() {
  const { t } = useTranslation();
  const { tasks, upsertTask, deleteTask, sprints } = useStore();
  const rotation = useLearnStore((s) => s.rotation);
  const learningSessions = useLearnStore((s) => s.sessions);
  const [view, setView] = useState<View>("month");
  const [anchor, setAnchor] = useState(new Date());
  const [dragId, setDragId] = useState<string | null>(null);
  const navigate = useNavigate();

  const rotationByDay = useMemo(() => {
    const map = new Map<number, { icon: string; subject: string }>();
    for (const r of rotation) {
      if (r.enabled) map.set(r.dayOfWeek, { icon: r.icon, subject: r.subject });
    }
    return map;
  }, [rotation]);

  const range = useMemo(() => {
    if (view === "month") {
      return eachDayOfInterval({
        start: startOfWeek(startOfMonth(anchor)),
        end: endOfWeek(endOfMonth(anchor)),
      });
    }
    if (view === "week") {
      return eachDayOfInterval({ start: startOfWeek(anchor), end: endOfWeek(anchor) });
    }
    return [anchor];
  }, [view, anchor]);

  const activeSprint = sprints.find((sprint) => sprint.status === "active");
  const sprintStart = activeSprint ? startOfDay(activeSprint.startDate).getTime() : 0;
  const sprintEnd = activeSprint ? endOfDay(activeSprint.endDate).getTime() : 0;
  const inSprint = (day: Date) => !!activeSprint && day.getTime() >= sprintStart && day.getTime() <= sprintEnd;
  const goPrev = () => setAnchor(view === "month" ? addMonths(anchor, -1) : addDays(anchor, view === "week" ? -7 : -1));
  const goNext = () => setAnchor(view === "month" ? addMonths(anchor, 1) : addDays(anchor, view === "week" ? 7 : 1));

  const dropOn = async (day: Date) => {
    if (!dragId) return;
    const task = tasks.find((x) => x.id === dragId);
    if (!task) return;
    const target = task.deadline ? new Date(task.deadline) : new Date();
    target.setFullYear(day.getFullYear(), day.getMonth(), day.getDate());
    await upsertTask({ ...task, deadline: target.getTime() });
    toast.success(t("calendar.scheduled", { title: task.title, date: formatWhen(target, "MMM d") }));
    setDragId(null);
  };

  const unschedule = async (task: Task) => {
    const { deadline: _deadline, ...rest } = task;
    void _deadline;
    await upsertTask({ ...rest, deadline: undefined });
    toast.success(t("calendar.removed", { title: task.title }));
  };

  const removeTask = async (task: Task) => {
    await deleteTask(task.id);
    toast.success(t("calendar.deleted", { title: task.title }));
  };

  return (
    <PageContainer className="max-w-none">
      <PageHeader
        title={t("nav.calendar")}
        description="Drag tasks onto days to schedule them. Click a task pill to edit or remove it."
        actions={
          <div className="flex items-center gap-2">
            <Button size="sm" variant="ghost" onClick={goPrev}><ChevronLeft className="h-4 w-4" /></Button>
            <Button size="sm" variant="outline" onClick={() => setAnchor(new Date())}>{t("common.today")}</Button>
            <Button size="sm" variant="ghost" onClick={goNext}><ChevronRight className="h-4 w-4" /></Button>
            <div className="border rounded-md p-0.5 flex">
              {(["month", "week", "day"] as View[]).map((v) => (
                <button key={v} onClick={() => setView(v)}
                  className={cn("px-3 py-1 text-xs rounded capitalize", view === v ? "bg-primary text-primary-foreground" : "text-muted-foreground")}>
                  {v}
                </button>
              ))}
            </div>
          </div>
        }
      />

      {activeSprint && (
        <div className="mb-3 inline-flex items-center gap-2 rounded-md border border-primary/30 bg-primary/10 px-3 py-1.5 text-xs">
          <span className="font-medium">{activeSprint.name}</span>
          <span className="text-muted-foreground">{fmt.date(activeSprint.startDate)} → {fmt.date(activeSprint.endDate)}</span>
        </div>
      )}

      <div className="grid lg:grid-cols-[1fr_280px] gap-4">
        <div className="rounded-xl border bg-card p-3">
          <div className="text-sm font-display font-semibold mb-3">{formatWhen(anchor, "MMMM yyyy")}</div>
          {view === "month" ? (
            <>
              <div className="grid grid-cols-7 mb-1">
                {Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(anchor), i)).map((d) => (
                  <div key={d.getDay()} className="text-[10px] uppercase tracking-wide text-muted-foreground py-1 px-2">{formatWhen(d, "EEE")}</div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1">
                {range.map((day) => {
                  const dayTasks = tasks.filter((t) => t.deadline && isSameDay(t.deadline, day));
                  return (
                    <div key={day.toISOString()}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => dropOn(day)}
                      className={cn(
                        "min-h-[88px] rounded-md border p-1.5 text-xs transition-colors",
                        isSameMonth(day, anchor) ? "bg-background" : "bg-muted/30 text-muted-foreground",
                        isToday(day) && "border-primary",
                        inSprint(day) && "bg-primary/5",
                      )}>
                      <div className={cn("text-[11px] font-medium tabular-nums mb-1", isToday(day) && "text-primary")}>
                        {formatWhen(day, "d")}
                      </div>
                      <div className="space-y-0.5">
                        {(() => {
                          const dow = day.getDay();
                          const rot = rotationByDay.get(dow);
                          const daySessions = learningSessions.filter((s) => s.date === format(day, "yyyy-MM-dd"));
                          return (
                            <>
                              {rot && (
                                <div className="truncate text-[10px] px-1 py-0.5 rounded bg-primary/10 text-primary">
                                  {rot.icon} {rot.subject}
                                </div>
                              )}
                              {daySessions.slice(0, 1).map((s) => (
                                <div key={s.id} className="truncate text-[10px] px-1 py-0.5 rounded bg-success/15 text-success">
                                  ◷ {t("time.min", { count: s.duration })} {s.subject}
                                </div>
                              ))}
                            </>
                          );
                        })()}
                        {dayTasks.slice(0, 3).map((t) => (
                          <TaskPill
                            key={t.id}
                            task={t}
                            onDragStart={() => setDragId(t.id)}
                            onEdit={() => navigate({ to: "/tasks/$taskId", params: { taskId: t.id } })}
                            onUnschedule={() => unschedule(t)}
                            onDelete={() => removeTask(t)}
                          />
                        ))}
                        {dayTasks.length > 3 && (
                          <div className="text-[10px] text-muted-foreground">+{dayTasks.length - 3} more</div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <div className={cn("grid gap-2", view === "week" ? "grid-cols-7" : "grid-cols-1")}>
              {range.map((day) => {
                const dayTasks = tasks.filter((t) => t.deadline && isSameDay(t.deadline, day));
                return (
                  <div key={day.toISOString()}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => dropOn(day)}
                    className={cn("rounded-md border p-3 min-h-[280px]", isToday(day) && "border-primary", inSprint(day) && "bg-primary/5")}>
                    <div className="text-sm font-medium mb-2">
                      <div className="text-[10px] text-muted-foreground uppercase">{formatWhen(day, "EEE")}</div>
                      {formatWhen(day, "MMM d")}
                    </div>
                    <div className="space-y-1">
                      {(() => {
                        const rot = rotationByDay.get(day.getDay());
                        const daySessions = learningSessions.filter((s) => s.date === format(day, "yyyy-MM-dd"));
                        return (
                          <>
                            {rot && (
                              <div className="text-[11px] px-2 py-1 rounded bg-primary/10 text-primary">
                                {rot.icon} {rot.subject}
                              </div>
                            )}
                            {daySessions.map((s) => (
                              <div key={s.id} className="text-[11px] px-2 py-1 rounded bg-success/10 text-success">
                                ◷ {t("time.min", { count: s.duration })} {s.subject} — {s.topic}
                              </div>
                            ))}
                          </>
                        );
                      })()}
                      {dayTasks.map((t) => (
                        <TaskPill
                          key={t.id}
                          task={t}
                          variant="row"
                          onDragStart={() => setDragId(t.id)}
                          onEdit={() => navigate({ to: "/tasks/$taskId", params: { taskId: t.id } })}
                          onUnschedule={() => unschedule(t)}
                          onDelete={() => removeTask(t)}
                        />
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <aside className="rounded-xl border bg-card p-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">{t("calendar.unscheduled")}</div>
          <div className="space-y-1 max-h-[60vh] overflow-y-auto scrollbar-thin">
            {tasks.filter((t) => !t.deadline && t.status !== "done").map((t) => (
              <div key={t.id} draggable onDragStart={() => setDragId(t.id)}
                className="text-xs px-2 py-1.5 rounded border bg-background cursor-grab hover:border-primary/40">
                {t.title}
              </div>
            ))}
            {tasks.filter((t) => !t.deadline && t.status !== "done").length === 0 && (
              <div className="text-xs text-muted-foreground py-3 text-center">{t("calendar.caughtUp")}</div>
            )}
          </div>
          <div className="mt-3 pt-3 border-t text-[11px] text-muted-foreground">
            {t("calendar.hint")} <Link to="/tasks" className="text-primary hover:underline">{t("calendar.tasksPage")}</Link>
          </div>
        </aside>
      </div>

    </PageContainer>
  );
}

function TaskPill({
  task, variant = "chip", onDragStart, onEdit, onUnschedule, onDelete,
}: {
  task: Task;
  variant?: "chip" | "row";
  onDragStart: () => void;
  onEdit: () => void;
  onUnschedule: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <div
          draggable
          onDragStart={onDragStart}
          className={cn(
            "truncate cursor-pointer",
            variant === "chip"
              ? "text-[10px] px-1 py-0.5 rounded bg-primary/15 text-primary hover:bg-primary/25"
              : "text-[11px] px-2 py-1 rounded bg-primary/10 text-foreground hover:bg-primary/20",
          )}
        >
          {variant === "row" ? "• " : ""}{task.deadline ? `${fmt.time(task.deadline)} ` : ""}{task.title}
        </div>
      </PopoverTrigger>
      <PopoverContent className="w-56 p-1" align="start">
        <div className="px-2 py-1.5 text-xs font-medium truncate border-b mb-1">{task.title}</div>
        <button
          onClick={() => { setOpen(false); onEdit(); }}
          className="w-full flex items-center gap-2 px-2 py-1.5 text-xs rounded hover:bg-accent text-start"
        >
          <Pencil className="h-3.5 w-3.5" /> {t("tasks.edit")}
        </button>
        <button
          onClick={() => { setOpen(false); onUnschedule(); }}
          className="w-full flex items-center gap-2 px-2 py-1.5 text-xs rounded hover:bg-accent text-start"
        >
          <CalendarOff className="h-3.5 w-3.5" /> Remove from calendar
        </button>
        <button
          onClick={() => { setOpen(false); onDelete(); }}
          className="w-full flex items-center gap-2 px-2 py-1.5 text-xs rounded hover:bg-destructive/10 text-destructive text-start"
        >
          <Trash2 className="h-3.5 w-3.5" /> Delete task
        </button>
      </PopoverContent>
    </Popover>
  );
}