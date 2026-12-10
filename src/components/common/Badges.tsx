import { useTranslation } from "react-i18next";
import { ArrowDown, ArrowUp, Ban, Circle, CircleCheck, Inbox, Minus, Play, TriangleAlert } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import type { TaskStatus, Priority, WorkItemKind } from "@/core/types";

const STATUS_ICONS: Record<TaskStatus, LucideIcon> = {
  backlog: Inbox,
  todo: Circle,
  in_progress: Play,
  blocked: Ban,
  done: CircleCheck,
};

const PRIORITY_ICONS: Record<Priority, LucideIcon> = {
  low: ArrowDown,
  med: Minus,
  high: ArrowUp,
  urgent: TriangleAlert,
};

const STATUS_STYLES: Record<TaskStatus, string> = {
  backlog: "bg-status-backlog/15 text-status-backlog border-status-backlog/30",
  todo: "bg-status-todo/15 text-status-todo border-status-todo/30",
  in_progress: "bg-status-progress/15 text-status-progress border-status-progress/30",
  blocked: "bg-status-blocked/15 text-status-blocked border-status-blocked/30",
  done: "bg-status-done/15 text-status-done border-status-done/30",
};

const PRIORITY_STYLES: Record<Priority, string> = {
  low: "bg-priority-low/15 text-priority-low border-priority-low/30",
  med: "bg-priority-med/15 text-priority-med border-priority-med/30",
  high: "bg-priority-high/15 text-priority-high border-priority-high/30",
  urgent: "bg-priority-urgent/15 text-priority-urgent border-priority-urgent/30",
};

export function StatusBadge({ status, className }: { status: TaskStatus; className?: string }) {
  const { t } = useTranslation();
  const Icon = STATUS_ICONS[status];
  return (
    <span className={cn(
      "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium",
      STATUS_STYLES[status], className,
    )}>
      <Icon className="h-3 w-3" />
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {t(`status.${status}`)}
    </span>
  );
}

export function PriorityBadge({ priority, className }: { priority: Priority; className?: string }) {
  const { t } = useTranslation();
  const Icon = PRIORITY_ICONS[priority];
  return (
    <span className={cn(
      "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide",
      PRIORITY_STYLES[priority], className,
    )}>
      <Icon className="h-3 w-3" />
      {t(`priority.${priority}`)}
    </span>
  );
}

export function KindBadge({ kind }: { kind?: WorkItemKind }) {
  const { t } = useTranslation();
  const value = kind ?? "task";
  return (
    <span className="inline-flex items-center rounded-md border border-border bg-muted px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
      {t(`kind.${value}`)}
    </span>
  );
}
