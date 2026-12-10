import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { differenceInCalendarDays, startOfDay } from "date-fns";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Archive, ChevronDown, Plus, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { KindBadge } from "@/components/common/Badges";
import { EmptyState } from "@/components/common/Card";
import { TaskRow } from "@/components/tasks/TaskCard";
import { SizeBadge, SizePicker } from "@/components/sprints/SizePicker";
import { useStore } from "@/core/store";
import { authState, subscribeAuth, viewUserId } from "@/core/session";
import { fromDateInput } from "@/core/project-meta";
import {
  burndownSeries, completedPoints, kindOf, liveTotals, rangesOverlap, velocityAverage, WORK_KINDS,
} from "@/core/sprints";
import type { Milestone, Sprint, SprintStatus, Task, TaskStatus, WorkItemKind } from "@/core/types";
import { fmt, taskScore } from "@/core/utils";
import { cn } from "@/lib/utils";

export function useCanPlan() {
  const user = useSyncExternalStore(subscribeAuth, () => authState().user);
  const viewing = useSyncExternalStore(subscribeAuth, () => !!viewUserId());
  return user?.role === "admin" && !viewing;
}

type Totals = { scope: number; done: number; remaining: number; unestimated: number };
type ProjectRef = { id: string; name: string };

const STATUS_DOT: Record<TaskStatus, string> = {
  backlog: "bg-status-backlog",
  todo: "bg-status-todo",
  in_progress: "bg-status-progress",
  blocked: "bg-status-blocked",
  done: "bg-status-done",
};

const SPRINT_DOT: Record<SprintStatus, string> = {
  planned: "bg-status-todo",
  active: "bg-status-progress",
  closed: "bg-muted-foreground/50",
};

function sprintTotals(sprint: Sprint | undefined, tasks: Task[], milestones: Milestone[]): Totals {
  if (!sprint) return { scope: 0, done: 0, remaining: 0, unestimated: 0 };
  return sprint.status === "planned"
    ? liveTotals(sprint.id, tasks, milestones)
    : chartTotals(sprint, tasks, milestones);
}

/** Open work with no sprint: what can still be planned. */
function unscheduledTasks(tasks: Task[], query: string, kind: string) {
  const needle = query.trim().toLowerCase();
  if (kind === "milestone") return [];
  return tasks.filter((task) => {
    if (task.sprintId || task.archived || task.status === "done") return false;
    if (task.recurrence && task.recurrence.freq !== "none" && !task.recurrenceParentId) return false;
    if (needle && !task.title.toLowerCase().includes(needle)) return false;
    return kind === "all" || kindOf(task) === kind;
  });
}

function unscheduledMilestones(milestones: Milestone[], query: string, kind: string) {
  const needle = query.trim().toLowerCase();
  if (kind !== "all" && kind !== "milestone") return [];
  return milestones.filter((item) => {
    if (item.sprintId || item.done) return false;
    return !needle || item.title.toLowerCase().includes(needle);
  });
}

function useSprintActions() {
  const { t } = useTranslation();
  const { upsertTask, upsertMilestone } = useStore();
  const run = async (work: () => Promise<unknown>, success: string) => {
    try {
      await work();
      toast.success(success);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("sprints.failed"));
    }
  };
  return {
    addTask: (task: Task, sprint: Sprint) =>
      run(() => upsertTask({ id: task.id, sprintId: sprint.id }), t("sprints.added", { name: sprint.name })),
    removeTask: (task: Task) =>
      run(() => upsertTask({ id: task.id, sprintId: null }), t("sprints.removed")),
    addMilestone: (id: string, sprint: Sprint) =>
      run(() => upsertMilestone({ id, sprintId: sprint.id }), t("sprints.added", { name: sprint.name })),
    removeMilestone: (id: string) =>
      run(() => upsertMilestone({ id, sprintId: null }), t("sprints.removed")),
  };
}

/* ------------------------------------------------------------------ */
/* Dashboard card                                                      */
/* ------------------------------------------------------------------ */

export function SprintSummary() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const canPlan = useCanPlan();
  const { tasks, milestones, sprints } = useStore();
  const actions = useSprintActions();
  const openSprints = useMemo(
    () => sprints.filter((item) => item.status !== "closed").sort((a, b) => a.startDate - b.startDate),
    [sprints],
  );
  const [selectedId, setSelectedId] = useState("");

  useEffect(() => {
    if (selectedId && openSprints.some((item) => item.id === selectedId)) return;
    setSelectedId(openSprints.find((item) => item.status === "active")?.id || openSprints[0]?.id || "");
  }, [openSprints, selectedId]);

  const sprint = openSprints.find((item) => item.id === selectedId);

  if (!sprint) {
    return (
      <section className="rounded-xl border bg-card p-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">{t("sprints.title")}</h2>
          <Link to="/sprints" className="text-xs text-primary hover:underline">{t("sprints.openBoard")}</Link>
        </div>
        <EmptyState>
          <p className="mb-3">{t("sprints.empty")}</p>
          {canPlan && (
            <Button size="sm" onClick={() => navigate({ to: "/sprints" })}>{t("sprints.create")}</Button>
          )}
        </EmptyState>
      </section>
    );
  }

  const totals = sprintTotals(sprint, tasks, milestones);
  const daysLeft = differenceInCalendarDays(startOfDay(sprint.endDate), startOfDay(new Date()));
  const inTasks = tasks.filter((task) => task.sprintId === sprint.id && !task.archived);
  const open = inTasks.filter((task) => task.status !== "done").sort((a, b) => taskScore(b) - taskScore(a));

  return (
    <section className="rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            {t("sprints.title")}
          </div>
          <div className="flex items-center gap-2">
            <h2 className="truncate text-base font-semibold">{sprint.name}</h2>
            <SprintStatusChip status={sprint.status} />
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {sprint.goal && <>{sprint.goal}<span className="mx-1.5">·</span></>}
            {fmt.date(sprint.startDate)} → {fmt.date(sprint.endDate)}
            <span className="mx-1.5">·</span>
            {t("sprints.daysLeft", { count: daysLeft })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {openSprints.length > 1 && (
            <SprintPicker sprints={openSprints} value={sprint.id} onChange={setSelectedId} className="h-8 w-48" />
          )}
          {canPlan && <AddToSprint sprint={sprint} />}
          <Button size="sm" variant="ghost" asChild>
            <Link to="/sprints">{t("sprints.openBoard")}</Link>
          </Button>
        </div>
      </div>

      <div className="mt-4 grid items-center gap-4 md:grid-cols-[minmax(0,1fr)_auto]">
        <SprintProgress totals={totals} />
        <StatusCounts tasks={inTasks} />
      </div>

      <div className="mt-5">
        <div className="mb-1 flex items-center gap-2 px-1 text-xs font-medium">
          {t("sprints.upNext")}
          <CountPill value={open.length} />
        </div>
        {open.length === 0 ? (
          <EmptyState>{inTasks.length ? t("sprints.allDone") : t("sprints.noItems")}</EmptyState>
        ) : (
          <div className="divide-y divide-border/50">
            {open.slice(0, 5).map((task) => (
              <div key={task.id} className="group/row flex items-center">
                <div className="min-w-0 flex-1">
                  <TaskRow task={task} undoStatus onClick={() => navigate({ to: "/tasks/$taskId", params: { taskId: task.id } })} />
                </div>
                {canPlan && (
                  <RowAction kind="remove" label={t("sprints.remove")} onClick={() => actions.removeTask(task)} />
                )}
              </div>
            ))}
          </div>
        )}
        {open.length > 5 && (
          <Link to="/sprints" className="mt-1 block px-3 text-xs text-primary hover:underline">
            {t("sprints.moreOpen", { count: open.length - 5 })}
          </Link>
        )}
      </div>
    </section>
  );
}

/** Searchable picker that assigns open, unscheduled work to a sprint. */
function AddToSprint({ sprint }: { sprint: Sprint }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { tasks, milestones, projects } = useStore();
  const actions = useSprintActions();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const poolTasks = unscheduledTasks(tasks, query, "all").sort((a, b) => taskScore(b) - taskScore(a)).slice(0, 30);
  const poolMilestones = unscheduledMilestones(milestones, query, "all").slice(0, 10);
  const projectName = (id?: string) => projects.find((project) => project.id === id)?.name;
  const empty = poolTasks.length === 0 && poolMilestones.length === 0;

  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); if (!next) setQuery(""); }}>
      <PopoverTrigger asChild>
        <Button size="sm"><Plus className="h-3.5 w-3.5" />{t("sprints.addToSprint")}</Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[22rem] p-0">
        <div className="flex items-center gap-2 border-b px-3">
          <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              if (poolTasks[0]) void actions.addTask(poolTasks[0], sprint);
              else if (poolMilestones[0]) void actions.addMilestone(poolMilestones[0].id, sprint);
            }}
            placeholder={t("sprints.search")}
            className="h-10 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </div>
        <div className="max-h-72 overflow-y-auto p-1">
          {empty && <p className="px-3 py-6 text-center text-xs text-muted-foreground">{t("sprints.nothingToAdd")}</p>}
          {poolTasks.map((task) => (
            <PickerRow
              key={task.id}
              badge={<KindBadge kind={kindOf(task)} />}
              title={task.title}
              project={projectName(task.projectId)}
              onPick={() => actions.addTask(task, sprint)}
            />
          ))}
          {poolMilestones.map((item) => (
            <PickerRow
              key={item.id}
              badge={<MilestoneBadge />}
              title={item.title}
              project={projectName(item.projectId)}
              onPick={() => actions.addMilestone(item.id, sprint)}
            />
          ))}
        </div>
        <button
          type="button"
          className="flex w-full items-center gap-2 border-t px-3 py-2 text-start text-xs text-primary hover:bg-muted/50"
          onClick={() => navigate({
            to: "/tasks/$taskId",
            params: { taskId: "new" },
            search: { status: "todo", sprintId: sprint.id, kind: "task" },
          })}
        >
          <Plus className="h-3.5 w-3.5" />{t("sprints.createInSprint")}
        </button>
      </PopoverContent>
    </Popover>
  );
}

function PickerRow({ badge, title, project, onPick }: { badge: ReactNode; title: string; project?: string; onPick: () => void }) {
  return (
    <button
      type="button"
      onClick={onPick}
      className="group flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-sm hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none"
    >
      {badge}
      <span className="min-w-0 flex-1 truncate">{title}</span>
      {project && <ProjectPill name={project} />}
      <Plus className="h-3.5 w-3.5 shrink-0 text-muted-foreground group-hover:text-primary" />
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Sprints page board                                                  */
/* ------------------------------------------------------------------ */

export function SprintDesk() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const canPlan = useCanPlan();
  const { tasks, milestones, sprints, projects, upsertMilestone, upsertSprint, deleteSprint, startSprint, closeSprint } = useStore();
  const actions = useSprintActions();
  const [selectedId, setSelectedId] = useState("");
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<string>("all");
  const [creating, setCreating] = useState(false);
  const [closing, setClosing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [addingMilestone, setAddingMilestone] = useState(false);
  const [view, setView] = useState<"current" | "archive">("current");
  const [archivedId, setArchivedId] = useState("");

  const ordered = useMemo(
    () => sprints.filter((sprint) => sprint.status !== "closed").sort((a, b) => a.startDate - b.startDate),
    [sprints],
  );
  const archived = useMemo(
    () => sprints.filter((sprint) => sprint.status === "closed").sort((a, b) => (b.closedAt ?? b.endDate) - (a.closedAt ?? a.endDate)),
    [sprints],
  );
  const active = ordered.find((sprint) => sprint.status === "active");

  // Closed sprints leave the current view, so closing one moves the board on to the next open sprint.
  useEffect(() => {
    if (selectedId && ordered.some((sprint) => sprint.id === selectedId)) return;
    setSelectedId(active?.id || ordered[0]?.id || "");
  }, [ordered, selectedId, active?.id]);

  const sprint = view === "archive"
    ? archived.find((item) => item.id === archivedId)
    : ordered.find((item) => item.id === selectedId);
  const showArchiveList = view === "archive" && !sprint;
  const frozen = !sprint || sprint.status === "closed" || !canPlan;
  const totals = sprintTotals(sprint, tasks, milestones);
  const overlap = sprint
    ? ordered.some((other) => other.id !== sprint.id && other.status !== "closed" && rangesOverlap(sprint, other))
    : false;
  const daysLeft = sprint ? differenceInCalendarDays(startOfDay(sprint.endDate), startOfDay(new Date())) : 0;
  const series = sprint && canPlan ? burndownSeries(sprint, tasks, milestones) : [];
  const planned = ordered.filter((item) => item.status === "planned");

  const inTasks = tasks.filter((task) => sprint && task.sprintId === sprint.id && !task.archived);
  const inMilestones = milestones.filter((item) => sprint && item.sprintId === sprint.id);
  const poolTasks = unscheduledTasks(tasks, query, kindFilter);
  const poolMilestones = unscheduledMilestones(milestones, query, kindFilter);

  return (
    <section className="rounded-xl border bg-card p-4">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        {view === "archive" ? (
          <div>
            <h2 className="text-sm font-semibold">{t("sprints.archiveTitle")}</h2>
            <p className="text-xs text-muted-foreground">{t("sprints.archiveHelp")}</p>
          </div>
        ) : (
          <div>
            <h2 className="text-sm font-semibold">{t("sprints.title")}</h2>
            <p className="text-xs text-muted-foreground">{canPlan ? t("sprints.help") : t("sprints.readOnly")}</p>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {view === "archive" ? (
            <>
              {sprint && (
                <Button size="sm" variant="ghost" onClick={() => setArchivedId("")}>{t("sprints.backToArchive")}</Button>
              )}
              <Button size="sm" variant="outline" onClick={() => { setView("current"); setArchivedId(""); }}>
                {t("sprints.backToCurrent")}
              </Button>
            </>
          ) : (
            <>
              {ordered.length > 0 && (
                <SprintPicker sprints={ordered} value={selectedId} onChange={setSelectedId} className="w-64" />
              )}
              {archived.length > 0 && (
                <Button size="sm" variant="ghost" onClick={() => setView("archive")}>
                  <Archive className="h-3.5 w-3.5" />{t("sprints.archiveCount", { count: archived.length })}
                </Button>
              )}
              {canPlan && <Button size="sm" onClick={() => setCreating(true)}><Plus className="h-3.5 w-3.5" />{t("sprints.create")}</Button>}
            </>
          )}
        </div>
      </div>

      {view === "current" && !sprint && (
        <EmptyState>{archived.length ? t("sprints.noOpen") : t("sprints.empty")}</EmptyState>
      )}

      {showArchiveList && (
        <ArchiveList sprints={archived} tasks={tasks} milestones={milestones} onOpen={setArchivedId} />
      )}

      {sprint && (
        <div className="space-y-4">
          <div className="rounded-lg border bg-muted/20 p-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <div className="truncate text-base font-semibold">{sprint.name}</div>
                  <SprintStatusChip status={sprint.status} />
                </div>
                {sprint.goal && <p className="text-sm text-muted-foreground">{sprint.goal}</p>}
                <p className="mt-1 text-xs text-muted-foreground">
                  {fmt.date(sprint.startDate)} → {fmt.date(sprint.endDate)}
                  {sprint.status !== "closed" && <><span className="mx-1.5">·</span>{t("sprints.daysLeft", { count: daysLeft })}</>}
                </p>
                {overlap && canPlan && <p className="mt-1 text-xs text-warning">{t("sprints.overlap")}</p>}
              </div>
              <div className="flex gap-2">
                <Metric label={t("sprints.scope")} value={totals.scope} />
                <Metric label={t("sprints.donePoints")} value={totals.done} />
                <Metric label={t("sprints.remaining")} value={totals.remaining} />
              </div>
            </div>
            <div className="mt-4">
              <SprintProgress totals={totals} />
            </div>
            {canPlan && (
              <div className="mt-4 flex flex-wrap items-center gap-2">
                {sprint.status === "planned" && (
                  <Button size="sm" onClick={async () => {
                    try {
                      await startSprint(sprint.id);
                      toast.success(t("sprints.started"));
                    } catch (error) {
                      toast.error(error instanceof Error ? error.message : t("sprints.failed"));
                    }
                  }}>{t("sprints.startSprint")}</Button>
                )}
                {sprint.status === "active" && (
                  <Button size="sm" variant="outline" onClick={() => setClosing(true)}>{t("sprints.closeSprint")}</Button>
                )}
                {sprint.status === "planned" && (
                  <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setDeleting(true)}>{t("sprints.deleteSprint")}</Button>
                )}
                {sprint.status === "closed" && (
                  <span className="text-xs text-muted-foreground">
                    {t("sprints.completed", { count: completedPoints(sprint, tasks, milestones) })}
                  </span>
                )}
              </div>
            )}
          </div>

          {series.length > 0 && (
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={series}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                  <Tooltip />
                  <Line type="monotone" dataKey="ideal" name={t("sprints.ideal")} stroke="var(--muted-foreground)" strokeDasharray="4 4" dot={false} />
                  <Line type="monotone" dataKey="scope" name={t("sprints.scope")} stroke="var(--warning)" dot={false} />
                  <Line type="monotone" dataKey="remaining" name={t("sprints.remaining")} stroke="var(--primary)" dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}

          <div className={cn("grid gap-4", !frozen && "lg:grid-cols-2")}>
            <Panel title={t("sprints.inSprint")} count={inTasks.length + inMilestones.length}>
              <ItemList
                tasks={inTasks}
                milestones={inMilestones}
                projects={projects}
                action={frozen ? undefined : "remove"}
                onTask={(task) => actions.removeTask(task)}
                onMilestone={(id) => actions.removeMilestone(id)}
              />
            </Panel>
            {!frozen && (
              <Panel
                title={t("sprints.unscheduled")}
                count={poolTasks.length + poolMilestones.length}
                extra={
                  <NewWorkMenu
                    onKind={(kind) => navigate({
                      to: "/tasks/$taskId",
                      params: { taskId: "new" },
                      search: { status: "todo", sprintId: sprint.id, kind },
                    })}
                    onMilestone={() => setAddingMilestone(true)}
                  />
                }
                toolbar={
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <Search className="pointer-events-none absolute start-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                      <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("sprints.search")} className="h-8 ps-8" />
                    </div>
                    <Select value={kindFilter} onValueChange={setKindFilter}>
                      <SelectTrigger className="h-8 w-32"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">{t("sprints.allKinds")}</SelectItem>
                        {WORK_KINDS.map((kind) => <SelectItem key={kind} value={kind}>{t(`kind.${kind}`)}</SelectItem>)}
                        <SelectItem value="milestone">{t("sprints.milestone")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                }
              >
                <ItemList
                  tasks={poolTasks.slice(0, 60)}
                  milestones={poolMilestones.slice(0, 20)}
                  projects={projects}
                  action="add"
                  onTask={(task) => actions.addTask(task, sprint)}
                  onMilestone={(id) => actions.addMilestone(id, sprint)}
                />
              </Panel>
            )}
          </div>
        </div>
      )}

      <SprintFormDialog
        open={creating}
        sprints={ordered}
        onOpenChange={setCreating}
        onCreate={async (draft) => {
          const created = await upsertSprint(draft);
          setSelectedId(created.id);
          toast.success(t("sprints.created"));
        }}
      />
      <Dialog open={deleting} onOpenChange={setDeleting}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t("sprints.deleteSprint")}</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">{t("sprints.confirmDelete")}</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(false)}>{t("common.cancel")}</Button>
            <Button variant="destructive" onClick={async () => {
              if (!sprint) return;
              try {
                await deleteSprint(sprint.id);
                toast.success(t("sprints.deleted"));
                setDeleting(false);
              } catch (error) {
                toast.error(error instanceof Error ? error.message : t("sprints.failed"));
              }
            }}>{t("common.delete")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={closing} onOpenChange={setClosing}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t("sprints.closeSprint")}</DialogTitle></DialogHeader>
          <CloseForm
            planned={planned}
            onCancel={() => setClosing(false)}
            onClose={async (moveTo) => {
              if (!sprint) return;
              try {
                await closeSprint(sprint.id, moveTo);
                toast.success(t("sprints.closedToast"));
                setClosing(false);
              } catch (error) {
                toast.error(error instanceof Error ? error.message : t("sprints.failed"));
              }
            }}
          />
        </DialogContent>
      </Dialog>
      <Dialog open={addingMilestone} onOpenChange={setAddingMilestone}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t("sprints.addMilestone")}</DialogTitle></DialogHeader>
          <MilestoneForm
            projects={projects.map((project) => ({ id: project.id, name: project.name }))}
            onCancel={() => setAddingMilestone(false)}
            onCreate={async (draft) => {
              if (!sprint) return;
              await upsertMilestone({ ...draft, sprintId: sprint.id, done: false });
              setAddingMilestone(false);
              toast.success(t("sprints.milestoneAdded"));
            }}
          />
        </DialogContent>
      </Dialog>
    </section>
  );
}

function ArchiveList({
  sprints, tasks, milestones, onOpen,
}: {
  sprints: Sprint[];
  tasks: Task[];
  milestones: Milestone[];
  onOpen: (id: string) => void;
}) {
  const { t } = useTranslation();
  if (sprints.length === 0) return <EmptyState>{t("sprints.archiveEmpty")}</EmptyState>;
  return (
    <div className="divide-y divide-border/50 rounded-lg border">
      {sprints.map((item) => {
        const totals = sprintTotals(item, tasks, milestones);
        const pct = totals.scope ? Math.round((totals.done / totals.scope) * 100) : 0;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onOpen(item.id)}
            className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2.5 text-start text-sm hover:bg-muted/50"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{item.name}</span>
              <span className="block text-xs text-muted-foreground">
                {fmt.date(item.startDate)} → {fmt.date(item.endDate)}
                {item.closedAt && <><span className="mx-1.5">·</span>{t("sprints.closedOn", { date: fmt.date(item.closedAt) })}</>}
              </span>
            </span>
            <span className="text-xs tabular-nums text-muted-foreground">
              {t("sprints.pointsOf", { done: totals.done, scope: totals.scope })}
            </span>
            <span className="w-10 text-end text-xs font-semibold tabular-nums">{pct}%</span>
          </button>
        );
      })}
    </div>
  );
}

function NewWorkMenu({ onKind, onMilestone }: { onKind: (kind: WorkItemKind) => void; onMilestone: () => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const item = "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-sm hover:bg-muted/60";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className="h-7 px-2 text-xs">
          <Plus className="h-3.5 w-3.5" />{t("sprints.newItem")}<ChevronDown className="h-3 w-3 opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-44 p-1">
        {WORK_KINDS.map((kind) => (
          <button key={kind} type="button" className={item} onClick={() => { setOpen(false); onKind(kind); }}>
            {t(`kind.${kind}`)}
          </button>
        ))}
        <div className="my-1 h-px bg-border" />
        <button type="button" className={item} onClick={() => { setOpen(false); onMilestone(); }}>
          {t("sprints.milestone")}
        </button>
      </PopoverContent>
    </Popover>
  );
}

/* ------------------------------------------------------------------ */
/* Shared pieces                                                       */
/* ------------------------------------------------------------------ */

function SprintPicker({ sprints, value, onChange, className }: { sprints: Sprint[]; value: string; onChange: (id: string) => void; className?: string }) {
  const { t } = useTranslation();
  return (
    <Select value={value || undefined} onValueChange={onChange}>
      <SelectTrigger className={className}><SelectValue /></SelectTrigger>
      <SelectContent>
        {sprints.map((item) => (
          <SelectItem key={item.id} value={item.id}>
            <span className="flex min-w-0 items-center gap-2">
              <span className={cn("h-2 w-2 shrink-0 rounded-full", SPRINT_DOT[item.status])} aria-label={t(`sprints.status.${item.status}`)} />
              <span className="truncate">{item.name}</span>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function SprintStatusChip({ status }: { status: SprintStatus }) {
  const { t } = useTranslation();
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
      <span className={cn("h-1.5 w-1.5 rounded-full", SPRINT_DOT[status])} />
      {t(`sprints.status.${status}`)}
    </span>
  );
}

function SprintProgress({ totals }: { totals: Totals }) {
  const { t } = useTranslation();
  const pct = totals.scope ? Math.round((totals.done / totals.scope) * 100) : 0;
  return (
    <div className="min-w-0">
      <div className="mb-1.5 flex items-baseline justify-between gap-3 text-xs">
        <span className="tabular-nums text-muted-foreground">{t("sprints.pointsOf", { done: totals.done, scope: totals.scope })}</span>
        <span className="font-semibold tabular-nums">{pct}%</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${pct}%` }} />
      </div>
      {totals.unestimated > 0 && (
        <p className="mt-1.5 text-[11px] text-muted-foreground">{t("sprints.unestimated", { count: totals.unestimated })}</p>
      )}
    </div>
  );
}

function StatusCounts({ tasks }: { tasks: Task[] }) {
  const { t } = useTranslation();
  const count = (...statuses: TaskStatus[]) => tasks.filter((task) => statuses.includes(task.status)).length;
  const cells: { status: TaskStatus; value: number }[] = [
    { status: "todo", value: count("backlog", "todo") },
    { status: "in_progress", value: count("in_progress") },
    ...(count("blocked") ? [{ status: "blocked" as const, value: count("blocked") }] : []),
    { status: "done", value: count("done") },
  ];
  return (
    <div className="flex gap-2">
      {cells.map((cell) => (
        <div key={cell.status} className="min-w-[4.5rem] rounded-lg border bg-muted/20 px-3 py-2">
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <span className={cn("h-1.5 w-1.5 rounded-full", STATUS_DOT[cell.status])} />
            {t(`status.${cell.status}`)}
          </div>
          <div className="text-lg font-semibold tabular-nums">{cell.value}</div>
        </div>
      ))}
    </div>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <div className="min-w-[4.5rem] rounded-lg border bg-card px-3 py-2">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className="text-lg font-semibold tabular-nums">{value}</div>
    </div>
  );
}

function CountPill({ value }: { value: number }) {
  return <span className="rounded-full bg-muted px-1.5 text-[10px] font-medium tabular-nums text-muted-foreground">{value}</span>;
}

function ProjectPill({ name }: { name: string }) {
  return <span className="max-w-[7rem] shrink-0 truncate rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">{name}</span>;
}

function MilestoneBadge() {
  const { t } = useTranslation();
  return (
    <span className="inline-flex items-center rounded-md border border-warning/30 bg-warning/10 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-warning">
      {t("sprints.milestone")}
    </span>
  );
}

function RowAction({ kind, label, onClick }: { kind: "add" | "remove"; label: string; onClick: () => void }) {
  const Icon = kind === "add" ? Plus : X;
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={(event) => { event.stopPropagation(); onClick(); }}
      className={cn(
        "grid h-6 w-6 shrink-0 place-items-center rounded-md text-muted-foreground transition-opacity",
        "sm:opacity-0 sm:group-hover/row:opacity-100 focus-visible:opacity-100",
        kind === "add" ? "hover:bg-primary/10 hover:text-primary" : "hover:bg-destructive/10 hover:text-destructive",
      )}
    >
      <Icon className="h-3.5 w-3.5" />
    </button>
  );
}

function Panel({
  title, count, extra, toolbar, children,
}: {
  title: string;
  count: number;
  extra?: ReactNode;
  toolbar?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex h-[26rem] flex-col overflow-hidden rounded-lg border bg-muted/10">
      <div className="space-y-2 border-b bg-card px-3 py-2">
        <div className="flex h-7 items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-medium">{title}<CountPill value={count} /></div>
          {extra}
        </div>
        {toolbar}
      </div>
      <div className="flex-1 overflow-y-auto p-1">{children}</div>
    </div>
  );
}

function ItemList({
  tasks, milestones, projects, action, onTask, onMilestone,
}: {
  tasks: Task[];
  milestones: Milestone[];
  projects: ProjectRef[];
  action?: "add" | "remove";
  onTask: (task: Task) => void;
  onMilestone: (id: string) => void;
}) {
  const { t } = useTranslation();
  const ids = new Set(tasks.map((task) => task.id));
  const roots = tasks.filter((task) => !task.parentTaskId || !ids.has(task.parentTaskId));
  const childrenOf = (id: string) => tasks.filter((task) => task.parentTaskId === id);
  if (roots.length === 0 && milestones.length === 0) {
    return <EmptyState>{t("sprints.noItems")}</EmptyState>;
  }
  const projectName = (id?: string) => projects.find((project) => project.id === id)?.name;
  const label = action === "add" ? t("sprints.add") : t("sprints.remove");
  return (
    <div className="space-y-px">
      {roots.map((task) => (
        <div key={task.id}>
          <WorkRow task={task} project={projectName(task.projectId)} action={action} label={label} onAction={() => onTask(task)} />
          {childrenOf(task.id).length > 0 && (
            <div className="ms-5 border-s ps-1">
              {childrenOf(task.id).map((child) => (
                <WorkRow key={child.id} task={child} project={projectName(child.projectId)} action={action} label={label} onAction={() => onTask(child)} />
              ))}
            </div>
          )}
        </div>
      ))}
      {milestones.map((item) => (
        <Row
          key={item.id}
          badge={<MilestoneBadge />}
          title={item.title}
          done={item.done}
          project={projectName(item.projectId)}
          points={item.points}
          action={action}
          label={label}
          onAction={() => onMilestone(item.id)}
        />
      ))}
    </div>
  );
}

function WorkRow({ task, project, action, label, onAction }: { task: Task; project?: string; action?: "add" | "remove"; label: string; onAction: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  return (
    <Row
      badge={<KindBadge kind={kindOf(task)} />}
      title={task.title}
      done={task.status === "done"}
      project={project}
      points={task.points}
      status={<span title={t(`status.${task.status}`)} className={cn("h-2 w-2 rounded-full", STATUS_DOT[task.status])} />}
      action={action}
      label={label}
      onAction={onAction}
      onOpen={() => navigate({ to: "/tasks/$taskId", params: { taskId: task.id } })}
    />
  );
}

function Row({
  badge, title, done, project, points, status, action, label, onAction, onOpen,
}: {
  badge: ReactNode;
  title: string;
  done?: boolean;
  project?: string;
  points?: number | null;
  status?: ReactNode;
  action?: "add" | "remove";
  label: string;
  onAction: () => void;
  onOpen?: () => void;
}) {
  return (
    <div className="group/row flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted/50">
      {badge}
      <button
        type="button"
        onClick={onOpen}
        disabled={!onOpen}
        className={cn("min-w-0 flex-1 truncate text-start", done && "text-muted-foreground line-through", onOpen && "hover:underline")}
      >
        {title}
      </button>
      <span className="hidden w-28 shrink-0 justify-end sm:flex">{project && <ProjectPill name={project} />}</span>
      <span className="grid w-3 shrink-0 place-items-center">{status}</span>
      <span className="flex w-9 shrink-0 justify-end"><SizeBadge points={points} /></span>
      {action ? <RowAction kind={action} label={label} onClick={onAction} /> : null}
    </div>
  );
}

export function ThisSprint() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const tasks = useStore((s) => s.tasks);
  const sprints = useStore((s) => s.sprints);
  const active = sprints.find((sprint) => sprint.status === "active");
  const mine = active ? tasks.filter((task) => task.sprintId === active.id && task.status !== "done" && !task.archived) : [];
  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="text-sm font-medium">{t("sprints.thisSprint")}</div>
        <Link to="/sprints" className="text-xs text-primary hover:underline">{t("sprints.open")}</Link>
      </div>
      {!active && <p className="text-xs text-muted-foreground">{t("sprints.empty")}</p>}
      {active && mine.length === 0 && <p className="text-xs text-muted-foreground">{t("sprints.emptyMine")}</p>}
      <div className="divide-y divide-border/50">
        {mine.slice(0, 6).map((task) => (
          <button key={task.id} type="button" onClick={() => navigate({ to: "/tasks/$taskId", params: { taskId: task.id } })} className="flex w-full items-center gap-2 py-2 text-start text-sm">
            <KindBadge kind={kindOf(task)} />
            <span className="truncate">{task.title}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function SprintVelocity() {
  const { t } = useTranslation();
  const { sprints, tasks, milestones } = useStore();
  const average = velocityAverage(sprints, tasks, milestones);
  if (!sprints.some((sprint) => sprint.status === "closed")) return null;
  return <p className="text-sm text-muted-foreground">{t("sprints.velocity", { count: average })}</p>;
}

function chartTotals(sprint: Sprint, tasks: Task[], milestones: Parameters<typeof liveTotals>[2]) {
  const series = burndownSeries(sprint, tasks, milestones);
  const last = series[series.length - 1];
  if (!last) return liveTotals(sprint.id, tasks, milestones);
  return {
    scope: last.scope,
    done: last.scope - last.remaining,
    remaining: last.remaining,
    unestimated: last.unestimated,
  };
}

function SprintFormDialog({
  open, onOpenChange, sprints, onCreate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sprints: Sprint[];
  onCreate: (draft: { name: string; goal?: string; startDate: number; endDate: number }) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [goal, setGoal] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const startAt = fromDateInput(start);
  const endAt = fromDateInput(end);
  const overlap = startAt != null && endAt != null && sprints.some((sprint) => sprint.status !== "closed" && rangesOverlap(sprint, { startDate: startAt, endDate: endAt }));

  useEffect(() => {
    if (!open) { setName(""); setGoal(""); setStart(""); setEnd(""); }
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>{t("sprints.create")}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div>
            <Label className="text-xs">{t("sprints.name")}</Label>
            <Input value={name} onChange={(event) => setName(event.target.value)} />
          </div>
          <div>
            <Label className="text-xs">{t("sprints.goal")}</Label>
            <Input value={goal} onChange={(event) => setGoal(event.target.value)} placeholder={t("sprints.goalPh")} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label className="text-xs">{t("sprints.start")}</Label>
              <Input type="date" value={start} onChange={(event) => setStart(event.target.value)} />
            </div>
            <div>
              <Label className="text-xs">{t("sprints.end")}</Label>
              <Input type="date" value={end} onChange={(event) => setEnd(event.target.value)} />
            </div>
          </div>
          {overlap && <p className="text-xs text-warning">{t("sprints.overlap")}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t("common.cancel")}</Button>
          <Button onClick={async () => {
            if (!name.trim() || startAt == null || endAt == null || endAt < startAt) {
              toast.error(t("sprints.badDates"));
              return;
            }
            try {
              await onCreate({ name: name.trim(), goal: goal.trim() || undefined, startDate: startAt, endDate: endAt });
              onOpenChange(false);
            } catch (error) {
              toast.error(error instanceof Error ? error.message : t("sprints.failed"));
            }
          }}>{t("common.create")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CloseForm({
  planned, onClose, onCancel,
}: {
  planned: Sprint[];
  onClose: (moveTo: string | null) => Promise<void>;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [moveTo, setMoveTo] = useState("none");
  return (
    <>
      <p className="text-sm text-muted-foreground">{t("sprints.closeHelp")}</p>
      <Select value={moveTo} onValueChange={setMoveTo}>
        <SelectTrigger><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="none">{t("sprints.unscheduled")}</SelectItem>
          {planned.map((sprint) => <SelectItem key={sprint.id} value={sprint.id}>{sprint.name}</SelectItem>)}
        </SelectContent>
      </Select>
      <DialogFooter>
        <Button variant="outline" onClick={onCancel}>{t("common.cancel")}</Button>
        <Button onClick={() => onClose(moveTo === "none" ? null : moveTo)}>{t("sprints.closeSprint")}</Button>
      </DialogFooter>
    </>
  );
}

function MilestoneForm({
  projects, onCreate, onCancel,
}: {
  projects: { id: string; name: string }[];
  onCreate: (draft: { projectId: string; title: string; date?: number; points?: number }) => Promise<void>;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [points, setPoints] = useState<number | null>(null);
  return (
    <>
      <div className="space-y-3">
        <div>
          <Label className="text-xs">{t("common.project")}</Label>
          <Select value={projectId || undefined} onValueChange={setProjectId}>
            <SelectTrigger><SelectValue placeholder={t("sprints.milestoneProject")} /></SelectTrigger>
            <SelectContent>
              {projects.map((project) => <SelectItem key={project.id} value={project.id}>{project.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label className="text-xs">{t("common.title")}</Label>
          <Input value={title} onChange={(event) => setTitle(event.target.value)} />
        </div>
        <div>
          <Label className="text-xs">{t("projects.target")}</Label>
          <Input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
        </div>
        <div>
          <Label className="text-xs">{t("sizes.label")}</Label>
          <SizePicker value={points} onChange={setPoints} />
        </div>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onCancel}>{t("common.cancel")}</Button>
        <Button onClick={async () => {
          if (!projectId || !title.trim()) {
            toast.error(t("sprints.pickProject"));
            return;
          }
          const when = fromDateInput(date);
          await onCreate({
            projectId,
            title: title.trim(),
            date: when ?? undefined,
            points: points ?? undefined,
          });
        }}>{t("common.add")}</Button>
      </DialogFooter>
    </>
  );
}
