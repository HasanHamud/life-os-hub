import { useSyncExternalStore } from "react";
import { useStore } from "@/core/store";
import { personName, usePeople } from "@/core/people";
import { authState, subscribeAuth } from "@/core/session";
import type { Task, TaskStatus } from "@/core/types";
import { StatusBadge, PriorityBadge, KindBadge } from "@/components/common/Badges";
import { kindOf } from "@/core/sprints";
import { SizeBadge } from "@/components/sprints/SizePicker";
import { fmt, isOverdue } from "@/core/utils";
import { Calendar, Link2, AlertCircle, NotebookPen } from "lucide-react";
import { cn } from "@/lib/utils";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

const statusWrites = new Map<string, Promise<unknown>>();

function enqueueStatus(id: string, write: () => Promise<void>) {
  const prev = statusWrites.get(id) ?? Promise.resolve();
  const next = prev.then(write, write);
  statusWrites.set(id, next);
  return next;
}

function AddedBy({ task }: { task: Task }) {
  const { t } = useTranslation();
  const people = usePeople();
  const me = useSyncExternalStore(subscribeAuth, () => authState().user);
  if (!task.createdBy || task.createdBy === me?.id) return null;
  const name = personName(people, task.createdBy);
  if (!name) return null;
  return <span className="truncate text-[10px] text-muted-foreground">{t("tasks.addedBy", { name })}</span>;
}

export function TaskCard({
  task, onClick, draggable = false, onDragStart,
}: {
  task: Task;
  onClick?: () => void;
  draggable?: boolean;
  onDragStart?: (e: React.DragEvent) => void;
}) {
  const { t } = useTranslation();
  const { tags, projects, tasks, workLogs, sprints } = useStore();
  const people = usePeople();
  const assignee = (task.assigneeIds ?? []).map((id) => personName(people, id)).filter(Boolean).join(", ");
  const taskTags = tags.filter((t) => task.tagIds.includes(t.id));
  const project = projects.find((p) => p.id === task.projectId);
  const subtaskCount = tasks.filter((t) => t.parentTaskId === task.id).length;
  const subtaskDone = tasks.filter((t) => t.parentTaskId === task.id && t.status === "done").length;
  const logged = workLogs.filter((entry) => entry.taskId === task.id);
  const loggedMinutes = logged.reduce((sum, entry) => sum + (entry.minutes || 0), 0);
  const loggedHours = String(Math.round((loggedMinutes / 60) * 100) / 100);
  const overdue = isOverdue(task);
  const blockedByDep = (task.dependsOnIds ?? []).some(
    (id) => tasks.find((t) => t.id === id)?.status !== "done"
  );

  return (
    <div
      onClick={onClick}
      draggable={draggable}
      onDragStart={onDragStart}
      className={cn(
        "group rounded-lg border bg-card hover:bg-surface-elevated p-3 cursor-pointer transition-all",
        "hover:border-primary/40 hover:shadow-soft",
        draggable && "active:opacity-50",
        overdue && "border-destructive/40",
      )}
    >
      <div className="flex items-start justify-between gap-2 mb-1.5">
        <div className="text-sm font-medium leading-snug text-foreground line-clamp-2">{task.title}</div>
        <div className="flex shrink-0 items-center gap-1">
          <KindBadge kind={kindOf(task)} />
          <PriorityBadge priority={task.priority} />
        </div>
      </div>

      {task.description && (
        <p className="text-xs text-muted-foreground line-clamp-2 mb-2">{task.description}</p>
      )}

      {(taskTags.length > 0 || project) && (
        <div className="flex flex-wrap gap-1 mb-2">
          {project && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
              {project.name}
            </span>
          )}
          {taskTags.map((t) => (
            <span key={t.id} className="text-[10px] px-1.5 py-0.5 rounded"
              style={{ backgroundColor: `${t.color}20`, color: t.color }}>
              #{t.name}
            </span>
          ))}
        </div>
      )}

      <div className="flex items-center justify-between text-[11px] text-muted-foreground gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {task.deadline && (
            <span className={cn("inline-flex items-center gap-1", overdue && "text-destructive")}>
              <Calendar className="h-3 w-3" />
              {fmt.deadline(task.deadline)}
            </span>
          )}
          {task.effort && <span>· {fmt.duration(task.effort)}</span>}
          <SizeBadge points={task.points} />
          {task.sprintId && (
            <span className="truncate rounded bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">
              {sprints.find((sprint) => sprint.id === task.sprintId)?.name}
            </span>
          )}
          {subtaskCount > 0 && (
            <span className="inline-flex items-center gap-1">
              <Link2 className="h-3 w-3" />
              {subtaskDone}/{subtaskCount}
            </span>
          )}
          {logged.length > 0 && (
            <span className="inline-flex items-center gap-1" title={t("tasks.workLog.title")}>
              <NotebookPen className="h-3 w-3" />
              {logged.length}
              {loggedMinutes > 0 && <span>· {t("tasks.workLog.total", { count: loggedHours })}</span>}
            </span>
          )}
          {assignee && <span className="truncate">{assignee}</span>}
          <AddedBy task={task} />
        </div>
        {blockedByDep && (
          <span title="Blocked by dependency" className="text-warning">
            <AlertCircle className="h-3.5 w-3.5" />
          </span>
        )}
      </div>
    </div>
  );
}

export function TaskRow({
  task, onClick, undoStatus = false,
}: {
  task: Task;
  onClick?: () => void;
  undoStatus?: boolean;
}) {
  const { t } = useTranslation();
  const setStatus = useStore((s) => s.setTaskStatus);
  const done = task.status === "done";

  function toggleStatus(e: React.MouseEvent) {
    e.stopPropagation();
    const previous: TaskStatus = task.status;
    const next: TaskStatus = done ? "todo" : "done";
    enqueueStatus(task.id, () => setStatus(task.id, next));
    if (!undoStatus) return;
    toast(next === "done"
      ? t("dashboard.markedDone", { title: task.title })
      : t("dashboard.reopened", { title: task.title }), {
      id: `task-status-${task.id}`,
      duration: 5000,
      action: {
        label: t("common.undo"),
        onClick: () => {
          enqueueStatus(task.id, () => setStatus(task.id, previous));
        },
      },
    });
  }

  return (
    <div className="group flex items-center gap-3 py-2 px-3 rounded-md hover:bg-surface-elevated transition-colors">
      <button
        onClick={toggleStatus}
        className={cn(
          "h-4 w-4 rounded border flex items-center justify-center shrink-0",
          done ? "bg-success border-success" : "border-muted-foreground/40 hover:border-foreground",
        )}
      >
        {done && <span className="text-[10px] text-background leading-none">✓</span>}
      </button>
      <button onClick={onClick} className="flex-1 min-w-0 text-start">
        <div className={cn("text-sm truncate", done && "line-through text-muted-foreground")}>
          {task.title}
        </div>
        <AddedBy task={task} />
      </button>
      <div className="flex items-center gap-2 opacity-80">
        {task.deadline && (
          <span className={cn("text-[11px] text-muted-foreground", isOverdue(task) && "text-destructive")}>
            {fmt.deadline(task.deadline)}
          </span>
        )}
        <KindBadge kind={kindOf(task)} />
        <PriorityBadge priority={task.priority} />
        <StatusBadge status={task.status} />
      </div>
    </div>
  );
}
