import { useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useStore } from "@/core/store";
import { PageContainer, PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { TaskCard, TaskRow } from "@/components/tasks/TaskCard";
import { CategoryChip, HealthBadge, MilestoneList, ProjectDates, ProjectGlyph } from "@/components/projects/ProjectMarks";
import { personName, usePeople } from "@/core/people";
import { useCanPlan } from "@/components/sprints/SprintDesk";
import { fmt, isDueToday, isOverdue } from "@/core/utils";
import type { Project, TaskStatus } from "@/core/types";
import { ArrowLeft, Columns3, List, ListTree, Plus } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { useTranslation } from "react-i18next";
import i18n from "@/core/i18n";

const COLUMNS: TaskStatus[] = ["backlog", "todo", "in_progress", "blocked", "done"];
const STATUS_DOT: Record<TaskStatus, string> = {
  backlog: "bg-status-backlog",
  todo: "bg-status-todo",
  in_progress: "bg-status-progress",
  blocked: "bg-status-blocked",
  done: "bg-status-done",
};
const VIEWS: { id: "tree" | "board" | "list"; icon: LucideIcon }[] = [
  { id: "tree", icon: ListTree },
  { id: "board", icon: Columns3 },
  { id: "list", icon: List },
];

export const Route = createFileRoute("/projects_/$projectId")({
  head: () => ({ meta: [{ title: i18n.t("meta.projects") }] }),
  component: ProjectDashboard,
});

function assignedIds(project: Project) {
  if (project.memberIds?.length) return project.memberIds;
  if (!project.memberIds && project.managerId) return [project.managerId];
  return [];
}

function ProjectDashboard() {
  const { t } = useTranslation();
  const { projectId } = Route.useParams();
  const navigate = useNavigate();
  const people = usePeople();
  const { projects, tasks, sessions, workLogs, milestones, sprints, loaded, setTaskStatus, replaceProjectMilestones } = useStore();
  const canPlan = useCanPlan();
  const [view, setView] = useState<"tree" | "board" | "list">("tree");
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<TaskStatus | null>(null);
  const project = projects.find((item) => item.id === projectId);

  if (loaded && !project) {
    return (
      <PageContainer>
        <Link to="/projects" className="mb-4 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-3 w-3 rtl:rotate-180" /> {t("nav.projects")}
        </Link>
        <p className="text-sm text-muted-foreground">{t("projects.missing")}</p>
      </PageContainer>
    );
  }

  if (!project) return null;

  const linked = tasks.filter((task) => task.projectId === project.id && !task.archived);
  const roots = linked.filter((task) => !task.parentTaskId);
  const done = linked.filter((task) => task.status === "done").length;
  const open = linked.filter((task) => task.status !== "done").length;
  const pct = linked.length ? Math.round((done / linked.length) * 100) : 0;
  const names = assignedIds(project).map((id) => personName(people, id) || t("common.unknown"));
  const tint = project.color || "#d4a574";
  const nextTask = linked
    .filter((task) => task.status !== "done" && task.deadline)
    .sort((a, b) => (a.deadline ?? 0) - (b.deadline ?? 0))[0];
  const effort = linked.reduce((sum, task) => sum + (task.effort || 0), 0);
  const taskIds = new Set(linked.map((task) => task.id));
  const logged = workLogs
    .filter((entry) => taskIds.has(entry.taskId))
    .reduce((sum, entry) => sum + (entry.minutes || 0), 0);
  const focusMin = Math.round(
    sessions
      .filter((session) => session.projectId === project.id && session.type === "focus")
      .reduce((sum, session) => sum + session.duration, 0) / 60,
  );
  const counts: { label: string; value: string | number; late?: boolean }[] = [
    { label: t("projects.total"), value: linked.length },
    { label: t("projects.done"), value: done },
    { label: t("projects.open"), value: open },
    { label: t("projects.dueToday"), value: linked.filter((task) => isDueToday(task) && task.status !== "done").length },
    { label: t("projects.overdue"), value: linked.filter(isOverdue).length },
    { label: t("projects.inProgress"), value: linked.filter((task) => task.status === "in_progress").length },
    { label: t("projects.blocked"), value: linked.filter((task) => task.status === "blocked").length },
    { label: t("projects.nextDeadline"), value: nextTask?.deadline ? fmt.date(nextTask.deadline) : t("common.none"), late: !!nextTask && isOverdue(nextTask) },
    { label: t("projects.effort"), value: fmt.duration(effort) },
    { label: t("projects.logged"), value: fmt.duration(logged) },
    { label: t("projects.focus"), value: fmt.duration(focusMin) },
  ];

  const openTask = (taskId: string) => navigate({ to: "/tasks/$taskId", params: { taskId } });

  const onDrop = async (status: TaskStatus) => {
    if (dragId) {
      await setTaskStatus(dragId, status);
      setDragId(null);
      setDragOver(null);
    }
  };

  return (
    <PageContainer className={view === "board" ? "max-w-none" : undefined}>
      <Link to="/projects" className="mb-4 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-3 w-3 rtl:rotate-180" /> {t("nav.projects")}
      </Link>
      <PageHeader
        className="mb-3"
        title={
          <span className="inline-flex items-center gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg" style={{ backgroundColor: `${tint}25`, color: tint }}>
              <ProjectGlyph name={project.icon} className="h-5 w-5" />
            </span>
            <span>{project.name}</span>
          </span>
        }
        description={[project.description, names.join(", ") || t("projects.noMembers")].filter(Boolean).join(" · ")}
        actions={
          <Button onClick={() => navigate({ to: "/tasks/$taskId", params: { taskId: "new" }, search: { projectId: project.id } })}>
            {t("projects.addTask")}
          </Button>
        }
      />

      <div className="mb-6 flex flex-wrap items-center gap-2">
        <HealthBadge tasks={linked} />
        {project.category && <CategoryChip category={project.category} />}
        <ProjectDates project={project} />
      </div>

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
        {counts.map((item) => (
          <div key={item.label} className="rounded-xl border bg-card p-4">
            <div className="text-xs text-muted-foreground">{item.label}</div>
            <div className={cn("mt-1 text-2xl font-semibold tabular-nums", item.late && "text-destructive")}>{item.value}</div>
          </div>
        ))}
      </div>

      <div className="mb-6">
        <div className="mb-1.5 flex items-center justify-between text-xs text-muted-foreground">
          <span>{done} / {linked.length}</span>
          <span className="tabular-nums">{pct}%</span>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-muted">
          <div className="h-full" style={{ width: `${pct}%`, backgroundColor: tint }} />
        </div>
        {project.createdAt && (
          <div className="mt-2 text-[10px] text-muted-foreground">{t("projects.created", { date: fmt.date(project.createdAt) })}</div>
        )}
      </div>

      <section className="mb-6 rounded-xl border bg-card p-4">
        <div className="mb-2 text-sm font-medium">{t("projects.milestones")}</div>
        <MilestoneList
          milestones={milestones.filter((item) => item.projectId === project.id)}
          sprints={sprints}
          canPlan={canPlan}
          onChange={(next) => {
            void replaceProjectMilestones(project.id, next.map((item) => ({ ...item, projectId: project.id })));
          }}
        />
      </section>

      <div className="mb-3 flex flex-wrap gap-1">
        {VIEWS.map((item) => {
          const Icon = item.icon;
          const on = view === item.id;
          return (
            <button key={item.id} type="button" onClick={() => setView(item.id)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors",
                on ? "border-primary bg-primary/10 text-foreground" : "border-border text-muted-foreground hover:text-foreground",
              )}>
              <Icon className="h-3.5 w-3.5" />
              {t(`projects.views.${item.id}`)}
            </button>
          );
        })}
      </div>

      {view === "tree" && (
        <div className="space-y-1">
          {roots.length === 0 && <div className="py-6 text-center text-xs text-muted-foreground">{t("projects.noTasks")}</div>}
          {roots.map((task) => (
            <div key={task.id}>
              <TaskRow task={task} onClick={() => openTask(task.id)} />
              {tasks.filter((child) => child.parentTaskId === task.id).map((child) => (
                <div key={child.id} className="ms-7">
                  <TaskRow task={child} onClick={() => openTask(child.id)} />
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {view === "list" && (
        <div className="space-y-1">
          {linked.length === 0 && <div className="py-6 text-center text-xs text-muted-foreground">{t("projects.noTasks")}</div>}
          {linked.map((task) => (
            <TaskRow key={task.id} task={task} onClick={() => openTask(task.id)} />
          ))}
        </div>
      )}

      {view === "board" && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3 lg:grid-cols-5">
          {COLUMNS.map((col) => {
            const items = roots.filter((task) => task.status === col);
            return (
              <div key={col}
                onDragOver={(event) => { event.preventDefault(); setDragOver(col); }}
                onDragLeave={() => setDragOver(null)}
                onDrop={() => { void onDrop(col); }}
                className={cn(
                  "min-h-[40vh] rounded-xl border border-transparent bg-surface/50 p-2 transition-colors",
                  dragOver === col && "border-primary/50 bg-primary/5",
                )}
              >
                <div className="mb-2 flex items-center justify-between px-2 py-1.5">
                  <div className="flex items-center gap-2">
                    <span className={cn("h-2 w-2 rounded-full", STATUS_DOT[col])} />
                    <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t(`status.${col}`)}</span>
                    <span className="text-[10px] tabular-nums text-muted-foreground">{items.length}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate({ to: "/tasks/$taskId", params: { taskId: "new" }, search: { status: col, projectId: project.id } })}
                    className="grid h-6 w-6 place-items-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="space-y-2">
                  {items.map((task) => (
                    <TaskCard key={task.id} task={task} draggable
                      onDragStart={() => setDragId(task.id)}
                      onClick={() => openTask(task.id)} />
                  ))}
                  {items.length === 0 && <div className="py-6 text-center text-[11px] text-muted-foreground">{t("tasks.drop")}</div>}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </PageContainer>
  );
}
