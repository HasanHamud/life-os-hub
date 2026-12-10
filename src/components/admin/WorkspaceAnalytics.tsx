import { useMemo, useState } from "react";
import { useStore } from "@/core/store";
import { eachDayOfInterval, subDays, isSameDay, startOfDay, endOfDay } from "date-fns";
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid,
  LineChart, Line, PieChart, Pie, Cell,
} from "recharts";
import { fmt, formatWhen } from "@/core/utils";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ChartCard } from "@/components/common/ChartCard";
import { useTranslation } from "react-i18next";

export function WorkspaceAnalytics() {
  const { t } = useTranslation();
  const { tasks, sessions } = useStore();

  const last30 = useMemo(() => eachDayOfInterval({ start: subDays(new Date(), 29), end: new Date() }), []);

  const stopwatchPerDay = last30.map((d) => {
    const total = sessions
      .filter((s) => s.type === "focus" && isSameDay(s.startTime, d))
      .reduce((a, s) => a + s.duration / 60, 0);
    return { date: formatWhen(d, "MMM d"), minutes: Math.round(total) };
  });

  const completedPerDay = last30.map((d) => ({
    date: formatWhen(d, "MMM d"),
    count: tasks.filter((task) => task.completedAt && isSameDay(task.completedAt, d)).length,
  }));

  const last7Stopwatch = stopwatchPerDay.slice(-7).reduce((a, x) => a + x.minutes, 0);
  const stopwatchScore = Math.min(100, Math.round((last7Stopwatch / (60 * 7)) * 100));
  const consistencyDays = stopwatchPerDay.slice(-14).filter((x) => x.minutes > 0).length;
  const consistencyScore = Math.round((consistencyDays / 14) * 100);
  const totalDone = tasks.filter((task) => task.status === "done").length;

  return (
    <section className="mb-6">
      <h2 className="text-sm font-semibold">{t("analytics.title")}</h2>
      <p className="mb-4 text-sm text-muted-foreground">{t("analytics.description")}</p>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <Stat label={t("analytics.score")} value={`${stopwatchScore}`} suffix="/100" hint={t("analytics.scoreHint")} />
        <Stat label={t("analytics.consistency")} value={`${consistencyScore}%`} hint={t("analytics.consistencyHint")} />
        <Stat label={t("analytics.stopwatchWeek")} value={fmt.duration(last7Stopwatch)} hint={t("analytics.totalMinutes")} />
        <Stat label={t("analytics.tasksChart")} value={String(totalDone)} hint={t("analytics.tasksHint")} />
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <ChartCard title={t("analytics.minutes30")}>
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={stopwatchPerDay}>
              <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="date" tick={{ fill: "var(--chart-text)", fontSize: 10 }} interval={4} />
              <YAxis tick={{ fill: "var(--chart-text)", fontSize: 10 }} />
              <Tooltip contentStyle={tooltipStyle} />
              <Bar dataKey="minutes" fill="var(--chart-primary)" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard title={t("analytics.tasksChart")}>
          <ResponsiveContainer width="100%" height={220}>
            <LineChart data={completedPerDay}>
              <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="date" tick={{ fill: "var(--chart-text)", fontSize: 10 }} interval={4} />
              <YAxis tick={{ fill: "var(--chart-text)", fontSize: 10 }} />
              <Tooltip contentStyle={tooltipStyle} />
              <Line type="monotone" dataKey="count" stroke="var(--chart-success)" strokeWidth={2} dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </ChartCard>
      </div>

      <ProjectStopwatch />

      <div className="grid md:grid-cols-3 gap-4 mt-6">
        <Summary title={t("analytics.daily")} range="today" />
        <Summary title={t("analytics.weekly")} range="week" />
        <Summary title={t("analytics.monthly")} range="month" />
      </div>
    </section>
  );
}

function ProjectStopwatch() {
  const { t } = useTranslation();
  const { projects, tasks, sessions } = useStore();
  const [range, setRange] = useState<7 | 30 | 90 | 0>(30);
  const [categoryFilter, setCategoryFilter] = useState<string>("all");

  const now = Date.now();
  const start = range === 0 ? 0 : subDays(new Date(), range).getTime();

  const taskProjectMap = useMemo(() => {
    const m = new Map<string, string>();
    tasks.forEach((task) => { if (task.projectId) m.set(task.id, task.projectId); });
    return m;
  }, [tasks]);

  const sessionProjectId = (s: typeof sessions[number]) =>
    s.projectId ?? (s.taskId ? taskProjectMap.get(s.taskId) : undefined);

  const categories = useMemo(() => {
    const set = new Set<string>();
    projects.forEach((p) => p.category && set.add(p.category));
    return Array.from(set);
  }, [projects]);

  const stats = useMemo(() => {
    const inRange = sessions.filter(
      (s) => s.type === "focus" && s.startTime >= start && s.startTime <= now && s.notes !== "__adjustment",
    );
    const rows = projects
      .filter((p) => !p.archived)
      .filter((p) => categoryFilter === "all" || (p.category ?? "") === categoryFilter)
      .map((p) => {
        const projSessions = inRange.filter((s) => sessionProjectId(s) === p.id);
        const minutes = Math.round(projSessions.reduce((a, s) => a + s.duration, 0) / 60);
        const projTasks = tasks.filter((task) => task.projectId === p.id && !task.archived);
        const completed = projTasks.filter(
          (task) => task.completedAt && task.completedAt >= start && task.completedAt <= now,
        ).length;
        return {
          id: p.id,
          name: p.name,
          color: p.color || "var(--chart-primary)",
          category: p.category || "—",
          minutes,
          totalTasks: projTasks.length,
          openTasks: projTasks.filter((task) => task.status !== "done").length,
          completed,
          sessions: projSessions.length,
        };
      })
      .sort((a, b) => b.minutes - a.minutes);

    const uncategorizedMinutes = Math.round(
      inRange
        .filter((s) => !sessionProjectId(s))
        .reduce((a, s) => a + s.duration, 0) / 60,
    );

    return { rows, uncategorizedMinutes, totalMinutes: rows.reduce((a, r) => a + r.minutes, 0) };
  }, [projects, tasks, sessions, start, now, categoryFilter, taskProjectMap]);

  const chartData = stats.rows.filter((r) => r.minutes > 0).slice(0, 10);

  return (
    <div className="rounded-xl border bg-card p-4 mt-6">
      <div className="flex items-center justify-between gap-3 mb-4 flex-wrap">
        <div>
          <div className="text-sm font-semibold">{t("analytics.projectStopwatch")}</div>
          <div className="text-[11px] text-muted-foreground">
            {t("analytics.tracked")} <span className="text-foreground font-medium">{fmt.duration(stats.totalMinutes)}</span>
            {stats.uncategorizedMinutes > 0 && <> · {t("analytics.noProject", { time: fmt.duration(stats.uncategorizedMinutes) })}</>}
          </div>
        </div>
        <div className="flex gap-2 flex-wrap">
          {categories.length > 0 && (
            <Select value={categoryFilter} onValueChange={setCategoryFilter}>
              <SelectTrigger className="h-8 w-40 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("analytics.allCategories")}</SelectItem>
                {categories.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
          {([7, 30, 90, 0] as const).map((r) => (
            <Button
              key={r}
              size="sm"
              variant={range === r ? "default" : "outline"}
              className="h-8 text-xs"
              onClick={() => setRange(r)}
            >
              {r === 0 ? t("analytics.allTime") : `${r}d`}
            </Button>
          ))}
        </div>
      </div>

      {chartData.length === 0 ? (
        <div className="h-[200px] grid place-items-center text-xs text-muted-foreground">
          {t("analytics.noSessions")}
        </div>
      ) : (
        <div className="grid lg:grid-cols-2 gap-4">
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={chartData} layout="vertical" margin={{ left: 8, right: 16 }}>
              <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" horizontal={false} />
              <XAxis type="number" tick={{ fill: "var(--chart-text)", fontSize: 10 }} />
              <YAxis type="category" dataKey="name" tick={{ fill: "var(--chart-text)", fontSize: 10 }} width={100} />
              <Tooltip
                contentStyle={tooltipStyle}
                formatter={(v: any) => fmt.duration(Number(v) || 0)}
              />
              <Bar dataKey="minutes" radius={[0, 4, 4, 0]}>
                {chartData.map((d) => <Cell key={d.id} fill={d.color} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>

          <ResponsiveContainer width="100%" height={260}>
            <PieChart>
              <Pie data={chartData} dataKey="minutes" nameKey="name" innerRadius={55} outerRadius={95} paddingAngle={2}>
                {chartData.map((d) => <Cell key={d.id} fill={d.color} />)}
              </Pie>
              <Tooltip
                contentStyle={tooltipStyle}
                formatter={(v: any) => fmt.duration(Number(v) || 0)}
              />
            </PieChart>
          </ResponsiveContainer>
        </div>
      )}

      {stats.rows.length > 0 && (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-start text-[11px] uppercase tracking-wide text-muted-foreground border-b">
                <th className="py-2 pe-3">{t("analytics.project")}</th>
                <th className="py-2 pe-3">{t("analytics.category")}</th>
                <th className="py-2 pe-3 text-end">{t("analytics.stopwatch")}</th>
                <th className="py-2 pe-3 text-end">{t("analytics.sessions")}</th>
                <th className="py-2 pe-3 text-end">{t("analytics.tasksDone")}</th>
                <th className="py-2 pe-3 text-end">{t("analytics.openTotal")}</th>
                <th className="py-2 text-end">{t("analytics.share")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50">
              {stats.rows.map((r) => {
                const share = stats.totalMinutes > 0 ? Math.round((r.minutes / stats.totalMinutes) * 100) : 0;
                return (
                  <tr key={r.id}>
                    <td className="py-2 pe-3">
                      <span className="inline-flex items-center gap-2">
                        <span className="h-2.5 w-2.5 rounded-full" style={{ background: r.color }} />
                        {r.name}
                      </span>
                    </td>
                    <td className="py-2 pe-3 text-muted-foreground">{r.category}</td>
                    <td className="py-2 pe-3 text-end tabular-nums font-medium">{fmt.duration(r.minutes)}</td>
                    <td className="py-2 pe-3 text-end tabular-nums">{r.sessions}</td>
                    <td className="py-2 pe-3 text-end tabular-nums">{r.completed}</td>
                    <td className="py-2 pe-3 text-end tabular-nums text-muted-foreground">{r.openTasks} / {r.totalTasks}</td>
                    <td className="py-2 text-end tabular-nums text-muted-foreground">{share}%</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Summary({ title, range }: { title: string; range: "today" | "week" | "month" }) {
  const { t } = useTranslation();
  const { tasks, sessions } = useStore();
  const now = new Date();
  const start = range === "today" ? startOfDay(now).getTime()
    : range === "week" ? subDays(now, 7).getTime()
    : subDays(now, 30).getTime();
  const end = endOfDay(now).getTime();

  const stopwatchMin = Math.round(sessions.filter((s) => s.type === "focus" && s.startTime >= start && s.startTime <= end)
    .reduce((a, s) => a + s.duration, 0) / 60);
  const completed = tasks.filter((task) => task.completedAt && task.completedAt >= start && task.completedAt <= end).length;
  const created = tasks.filter((task) => task.createdAt >= start && task.createdAt <= end).length;

  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-3">{title}</div>
      <div className="space-y-1.5 text-sm">
        <Row label={t("analytics.stopwatchTime")} value={fmt.duration(stopwatchMin)} />
        <Row label={t("analytics.tasksChart")} value={String(completed)} />
        <Row label={t("analytics.tasksCreated")} value={String(created)} />
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium tabular-nums">{value}</span>
    </div>
  );
}

const tooltipStyle = {
  background: "var(--popover)",
  border: "1px solid var(--border)",
  borderRadius: 8,
  color: "var(--popover-foreground)",
  fontSize: 12,
};

function Stat({ label, value, suffix, hint }: { label: string; value: string; suffix?: string; hint?: string }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="text-xs text-muted-foreground mb-1">{label}</div>
      <div className="text-2xl font-display font-semibold tabular-nums">
        {value}{suffix && <span className="text-sm text-muted-foreground">{suffix}</span>}
      </div>
      {hint && <div className="text-[10px] text-muted-foreground mt-1">{hint}</div>}
    </div>
  );
}
