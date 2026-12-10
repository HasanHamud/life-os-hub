import { differenceInCalendarDays, eachDayOfInterval, endOfDay, startOfDay } from "date-fns";
import type { Milestone, Sprint, SprintCommitment, SprintScopeEvent, Task, WorkItemKind } from "./types";
import { formatWhen } from "./utils";

export const WORK_KINDS: WorkItemKind[] = ["story", "task", "subtask", "bug"];
export const POINT_CHOICES = [1, 2, 3, 5, 8, 13] as const;

export const SIZES = [
  { key: "tiny", short: "XS", points: 1 },
  { key: "small", short: "S", points: 2 },
  { key: "medium", short: "M", points: 3 },
  { key: "large", short: "L", points: 5 },
  { key: "xl", short: "XL", points: 8 },
  { key: "huge", short: "XXL", points: 13 },
] as const;
export type Size = (typeof SIZES)[number];

/** The named size for a stored point value; older free-typed values map to the nearest size. */
export function sizeFor(points?: number | null): Size | null {
  const n = Number(points);
  if (!Number.isFinite(n) || n <= 0) return null;
  return SIZES.reduce((best, size) => (Math.abs(size.points - n) < Math.abs(best.points - n) ? size : best));
}

export function pointWeight(points?: number | null) {
  const n = Number(points);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

export function kindOf(task: Pick<Task, "kind" | "parentTaskId">): WorkItemKind {
  if (task.kind && WORK_KINDS.includes(task.kind)) return task.kind;
  return task.parentTaskId ? "subtask" : "task";
}

export function parentsFor(kind: WorkItemKind): WorkItemKind[] | null {
  if (kind === "story") return null;
  if (kind === "task" || kind === "bug") return ["story"];
  return ["story", "task", "bug"];
}

type Member = {
  itemType: "task" | "milestone";
  itemId: string;
  points: number | null;
  completed: boolean;
};

function applyEvents(seed: SprintCommitment[], events: SprintScopeEvent[], dayEnd: number): Member[] {
  const map = new Map<string, Member>();
  for (const entry of seed) {
    map.set(`${entry.itemType}:${entry.itemId}`, {
      itemType: entry.itemType,
      itemId: entry.itemId,
      points: entry.points ?? null,
      completed: false,
    });
  }
  for (const event of events) {
    if (event.at > dayEnd) continue;
    const key = `${event.itemType}:${event.itemId}`;
    const current = map.get(key) ?? {
      itemType: event.itemType,
      itemId: event.itemId,
      points: event.points ?? null,
      completed: false,
    };
    if (event.action === "add") {
      current.points = event.points ?? null;
      map.set(key, current);
    } else if (event.action === "remove") {
      map.delete(key);
    } else if (event.action === "repoint") {
      current.points = event.points ?? null;
      map.set(key, current);
    } else if (event.action === "complete") {
      current.completed = true;
      map.set(key, current);
    } else if (event.action === "reopen") {
      current.completed = false;
      map.set(key, current);
    }
  }
  return [...map.values()];
}

function counted(members: Member[], tasks: Task[]) {
  const present = new Set(members.filter((item) => item.itemType === "task").map((item) => item.itemId));
  return members.filter((item) => {
    if (item.itemType === "milestone") return true;
    const task = tasks.find((candidate) => candidate.id === item.itemId);
    if (!task?.parentTaskId) return true;
    return !present.has(task.parentTaskId);
  });
}

function finished(member: Member, dayEnd: number, tasks: Task[], milestones: Milestone[]) {
  if (member.completed) return true;
  if (member.itemType === "task") {
    const task = tasks.find((item) => item.id === member.itemId);
    return !!(task?.completedAt && task.completedAt <= dayEnd);
  }
  const milestone = milestones.find((item) => item.id === member.itemId);
  return !!(milestone?.doneAt && milestone.doneAt <= dayEnd) || !!(milestone?.done && (milestone.updatedAt || 0) <= dayEnd);
}

export function liveTotals(sprintId: string, tasks: Task[], milestones: Milestone[]) {
  const taskItems = tasks.filter((task) => task.sprintId === sprintId && !task.archived);
  const milestoneItems = milestones.filter((item) => item.sprintId === sprintId);
  const present = new Set(taskItems.map((task) => task.id));
  const rows = [
    ...taskItems
      .filter((task) => !task.parentTaskId || !present.has(task.parentTaskId))
      .map((task) => ({ points: task.points, done: task.status === "done" })),
    ...milestoneItems.map((item) => ({ points: item.points, done: !!item.done })),
  ];
  const scope = rows.reduce((sum, item) => sum + pointWeight(item.points), 0);
  const done = rows.filter((item) => item.done).reduce((sum, item) => sum + pointWeight(item.points), 0);
  return {
    scope,
    done,
    remaining: scope - done,
    unestimated: rows.filter((item) => pointWeight(item.points) === 1 && !item.points).length,
  };
}

export interface BurndownPoint {
  date: number;
  label: string;
  scope: number;
  remaining: number;
  ideal: number;
  unestimated: number;
}

export function burndownSeries(sprint: Sprint, tasks: Task[], milestones: Milestone[]): BurndownPoint[] {
  if (sprint.status === "planned" || !sprint.startDate || !sprint.endDate) return [];
  const start = startOfDay(sprint.startDate);
  const end = startOfDay(sprint.endDate);
  const today = startOfDay(new Date());
  const last = sprint.status === "active" && today.getTime() < end.getTime() ? today : end;
  if (last.getTime() < start.getTime()) return [];
  const days = eachDayOfInterval({ start, end: last });
  const span = Math.max(1, differenceInCalendarDays(end, start));
  const committed = counted(applyEvents(sprint.commitment ?? [], [], endOfDay(start).getTime()), tasks);
  const idealStart = committed.reduce((sum, item) => sum + pointWeight(item.points), 0);
  return days.map((day) => {
    const dayEnd = endOfDay(day).getTime();
    const rows = counted(applyEvents(sprint.commitment ?? [], sprint.scopeLog ?? [], dayEnd), tasks);
    const scope = rows.reduce((sum, item) => sum + pointWeight(item.points), 0);
    const remaining = rows
      .filter((item) => !finished(item, dayEnd, tasks, milestones))
      .reduce((sum, item) => sum + pointWeight(item.points), 0);
    const elapsed = differenceInCalendarDays(day, start);
    const ideal = Math.max(0, Math.round((idealStart - (idealStart * elapsed) / span) * 10) / 10);
    return {
      date: day.getTime(),
      label: formatWhen(day, "MMM d"),
      scope,
      remaining,
      ideal,
      unestimated: rows.filter((item) => !item.points).length,
    };
  });
}

export function completedPoints(sprint: Sprint, tasks: Task[], milestones: Milestone[]) {
  if (sprint.status !== "closed" || !sprint.closedAt) return 0;
  const rows = counted(applyEvents(sprint.commitment ?? [], sprint.scopeLog ?? [], sprint.closedAt), tasks);
  return rows
    .filter((item) => finished(item, sprint.closedAt!, tasks, milestones))
    .reduce((sum, item) => sum + pointWeight(item.points), 0);
}

export function velocityAverage(sprints: Sprint[], tasks: Task[], milestones: Milestone[]) {
  const recent = sprints
    .filter((sprint) => sprint.status === "closed")
    .sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0))
    .slice(0, 3);
  if (!recent.length) return 0;
  const total = recent.reduce((sum, sprint) => sum + completedPoints(sprint, tasks, milestones), 0);
  return Math.round((total / recent.length) * 10) / 10;
}

export function rangesOverlap(a: Pick<Sprint, "startDate" | "endDate">, b: Pick<Sprint, "startDate" | "endDate">) {
  return a.startDate <= b.endDate && b.startDate <= a.endDate;
}
