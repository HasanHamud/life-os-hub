import { create } from "zustand";
import { addDays, addMonths, addWeeks, addYears, format, startOfDay, isAfter } from "date-fns";
import {
  getAll, putOne, delOne, uid, getOne, clearStore, sprintAction,
} from "./db";
import type {
  Task, Project, Goal, Session, Tag, LogEntry, WorkLog, Settings, TaskStatus, Recurrence, Note,
  WeeklyPlan, WeekTemplate, Milestone, Sprint, WorkItemKind,
} from "./types";
import { DEFAULT_WEEK_CATEGORIES } from "./types";
import { normalizeProjectCategories, projectCategoryFor, seedProjectCategories } from "./project-meta";
import type {
  Account, Transaction, Category, Budget, SavingsGoal, FinanceRecurrence,
} from "./finance-types";
import { recomputeAccountBalances } from "./finance-utils";
import { DEFAULT_THEME, normalizeTheme } from "./theme";
import { normalizeLocale } from "./locale";
import { authState, viewUserId } from "./session";

type LoadGuard = { epoch: number; view: string | null };

let loadEpoch = 0;

function loadMoved(guard?: LoadGuard) {
  return !!guard && (loadEpoch !== guard.epoch || viewUserId() !== guard.view);
}

function workspaceOwnerId() {
  return viewUserId() || authState().user?.id || null;
}

function withSavedCategories(settings: Settings, saved: Partial<Settings> | undefined): Settings {
  if (!Array.isArray(saved?.projectCategories)) return settings;
  return { ...settings, projectCategories: saved.projectCategories, id: "global" };
}

function sameSettings(a: Settings, b: Settings): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    const left = (a as unknown as Record<string, unknown>)[key];
    const right = (b as unknown as Record<string, unknown>)[key];
    if (JSON.stringify(left) !== JSON.stringify(right)) return false;
  }
  return true;
}

function taskIdsOf(entry?: Partial<LogEntry> | null): string[] {
  if (!entry) return [];
  if (Array.isArray(entry.relatedTaskIds)) return entry.relatedTaskIds.filter((id) => !!id);
  return entry.relatedTaskId ? [entry.relatedTaskId] : [];
}

function scaleOrEmpty(value: LogEntry["mood"] | null | undefined): LogEntry["mood"] | undefined {
  return value == null ? undefined : value;
}

function normalizeLog(log: LogEntry): LogEntry {
  return { ...log, relatedTaskIds: taskIdsOf(log) };
}

function normalizeMilestone(item: Milestone): Milestone {
  return {
    ...item,
    done: !!item.done,
    sprintId: item.sprintId || undefined,
    points: item.points ?? undefined,
    date: item.date ?? undefined,
    doneAt: item.doneAt ?? undefined,
  };
}

function normalizeTask(task: Task): Task {
  const kind: WorkItemKind = task.kind ?? (task.parentTaskId ? "subtask" : "task");
  return {
    ...task,
    kind,
    sprintId: task.sprintId || undefined,
    points: kind === "subtask" ? undefined : (task.points ?? undefined),
    tagIds: task.tagIds ?? [],
    assigneeIds: task.assigneeIds ?? [],
  };
}

function normalizeWorkLog(entry: WorkLog): WorkLog {
  return {
    id: entry.id,
    taskId: entry.taskId,
    date: entry.date,
    content: entry.content,
    minutes: entry.minutes ?? null,
    authorId: entry.authorId,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  };
}

interface State {
  loaded: boolean;
  tasks: Task[];
  milestones: Milestone[];
  sprints: Sprint[];
  projects: Project[];
  goals: Goal[];
  sessions: Session[];
  tags: Tag[];
  logs: LogEntry[];
  workLogs: WorkLog[];
  settings: Settings;

  // Weekly plan
  weeklyPlans: WeeklyPlan[];
  weekTemplates: WeekTemplate[];

  // Finance
  accounts: Account[];
  transactions: Transaction[];
  categories: Category[];
  budgets: Budget[];
  savingsGoals: SavingsGoal[];
  notes: Note[];

  load: () => Promise<void>;

  // tasks
  upsertTask: (t: Partial<Omit<Task, "projectId" | "assigneeIds" | "sprintId" | "parentTaskId" | "points">> & {
    title?: string;
    projectId?: string | null;
    assigneeIds?: string[] | null;
    sprintId?: string | null;
    parentTaskId?: string | null;
    points?: number | null;
  }) => Promise<Task>;
  deleteTask: (id: string) => Promise<void>;
  setTaskStatus: (id: string, status: TaskStatus) => Promise<void>;

  // projects
  upsertProject: (p: Partial<Omit<Project, "managerId" | "memberIds" | "startDate" | "targetDate" | "category">> & {
    name?: string;
    managerId?: string | null;
    memberIds?: string[];
    startDate?: number | null;
    targetDate?: number | null;
    category?: string | null;
  }) => Promise<Project>;
  deleteProject: (id: string) => Promise<void>;

  upsertMilestone: (m: Partial<Omit<Milestone, "sprintId" | "points" | "date" | "doneAt">> & {
    title?: string;
    projectId?: string;
    sprintId?: string | null;
    points?: number | null;
    date?: number | null;
    doneAt?: number | null;
  }) => Promise<Milestone>;
  deleteMilestone: (id: string) => Promise<void>;
  replaceProjectMilestones: (projectId: string, next: Milestone[]) => Promise<void>;

  upsertSprint: (s: Partial<Sprint> & { name?: string }) => Promise<Sprint>;
  deleteSprint: (id: string) => Promise<void>;
  startSprint: (id: string) => Promise<void>;
  closeSprint: (id: string, moveTo: string | null) => Promise<void>;

  // goals
  upsertGoal: (g: Partial<Goal> & { title?: string }) => Promise<Goal>;
  deleteGoal: (id: string) => Promise<void>;

  // sessions
  addSession: (s: Omit<Session, "id">) => Promise<Session>;
  updateSession: (id: string, patch: Partial<Session>) => Promise<void>;
  deleteSession: (id: string) => Promise<void>;
  adjustDayFocus: (date: Date, deltaMinutes: number, note?: string) => Promise<void>;
  setDayFocus: (date: Date, totalMinutes: number) => Promise<void>;

  // tags
  upsertTag: (t: Partial<Tag> & { name?: string }) => Promise<Tag>;
  deleteTag: (id: string) => Promise<void>;

  // logs
  upsertLog: (l: Partial<LogEntry> & { content?: string; date?: string }) => Promise<LogEntry>;
  deleteLog: (id: string) => Promise<void>;

  upsertWorkLog: (entry: Partial<WorkLog> & { taskId?: string; content?: string; date?: string }) => Promise<WorkLog>;
  deleteWorkLog: (id: string) => Promise<void>;

  // settings
  updateSettings: (s: Partial<Settings>) => Promise<Settings>;
  addProjectCategory: (name: string) => Promise<boolean>;
  renameProjectCategory: (from: string, to: string) => Promise<boolean>;
  removeProjectCategory: (name: string) => Promise<void>;

  // recurrence: ensure recurring task instances exist for the next N days
  materializeRecurring: (guard?: LoadGuard) => Promise<void>;

  // ============ FINANCE ============
  upsertAccount: (a: Partial<Account> & { name?: string }) => Promise<Account>;
  deleteAccount: (id: string) => Promise<void>;

  upsertTransaction: (t: Partial<Transaction> & { type?: Transaction["type"]; amount?: number; accountId?: string }) => Promise<Transaction>;
  deleteTransaction: (id: string) => Promise<void>;

  upsertCategory: (c: Partial<Category> & { name?: string; type?: Category["type"] }) => Promise<Category>;
  deleteCategory: (id: string) => Promise<void>;

  upsertBudget: (b: Partial<Budget> & { categoryId?: string; limitAmount?: number }) => Promise<Budget>;
  deleteBudget: (id: string) => Promise<void>;

  upsertSavingsGoal: (g: Partial<SavingsGoal> & { title?: string; targetAmount?: number }) => Promise<SavingsGoal>;
  deleteSavingsGoal: (id: string) => Promise<void>;

  recomputeBalances: () => void;
  resetFinance: () => Promise<void>;
  materializeFinanceRecurring: (guard?: LoadGuard) => Promise<void>;

  // weekly plan
  upsertWeeklyPlan: (p: Partial<WeeklyPlan> & { weekStart?: number }) => Promise<WeeklyPlan>;
  deleteWeeklyPlan: (id: string) => Promise<void>;

  // templates
  upsertWeekTemplate: (t: Partial<WeekTemplate> & { name?: string }) => Promise<WeekTemplate>;
  deleteWeekTemplate: (id: string) => Promise<void>;
  applyWeekTemplate: (templateId: string, weekStart: number) => Promise<void>;

  // notes
  upsertNote: (n: Partial<Note> & { title?: string }) => Promise<Note>;
  deleteNote: (id: string) => Promise<void>;
  trashNote: (id: string) => Promise<void>;
  restoreNote: (id: string) => Promise<void>;
}

export const DEFAULT_SETTINGS: Settings = {
  id: "global",
  locale: "en",
  theme: DEFAULT_THEME,
  pomodoroFocus: 25,
  pomodoroBreak: 5,
  pomodoroLongBreak: 15,
  pomodoroLongEvery: 4,
  notificationsEnabled: false,
  workdayStart: 8,
  workdayEnd: 20,
  baseCurrency: "USD",
  usdToLbpRate: 90000,
  financeEnabled: false,
  projectCategories: seedProjectCategories([]),
};

export const useStore = create<State>((set, get) => ({
  loaded: false,
  tasks: [],
  milestones: [],
  sprints: [],
  projects: [],
  goals: [],
  sessions: [],
  tags: [],
  logs: [],
  workLogs: [],
  settings: DEFAULT_SETTINGS,

  accounts: [],
  transactions: [],
  categories: [],
  budgets: [],
  savingsGoals: [],
  notes: [],
  weeklyPlans: [],
  weekTemplates: [],

  load: async () => {
    const epoch = ++loadEpoch;
    const view = viewUserId();
    const guard = { epoch, view };
    const stale = () => loadMoved(guard);
    const [stored, t2, p2, g2, ses2, tg2, lg2, workLogs,
      acc2, tx2, cat2, bud2, sg2, n2,
      wp2, wt2, milestoneRows, sprintRows] = await Promise.all([
      getOne<Settings>("settings", "global"),
      getAll<Task>("tasks"),
      getAll<Project>("projects"),
      getAll<Goal>("goals"),
      getAll<Session>("sessions"),
      getAll<Tag>("tags"),
      getAll<LogEntry>("logs"),
      getAll<WorkLog>("workLogs"),
      getAll<Account>("accounts"),
      getAll<Transaction>("transactions"),
      getAll<Category>("categories"),
      getAll<Budget>("budgets"),
      getAll<SavingsGoal>("savingsGoals"),
      getAll<Note>("notes"),
      getAll<WeeklyPlan>("weeklyPlans"),
      getAll<WeekTemplate>("weekTemplates"),
      getAll<Milestone>("milestones"),
      getAll<Sprint>("sprints"),
    ]);
    if (stale()) return;
    let settings = stored;
    const owner = workspaceOwnerId();
    const usedCategories = p2
      .filter((project) => owner && project.userId === owner)
      .map((project) => project.category)
      .filter((name): name is string => !!name);
    const projectCategories = normalizeProjectCategories(settings?.projectCategories)
      ?? seedProjectCategories(usedCategories);
    if (!settings) {
      settings = { ...DEFAULT_SETTINGS, projectCategories };
    } else {
      // backfill new fields for existing installs
      settings = {
        ...DEFAULT_SETTINGS,
        ...settings,
        locale: normalizeLocale(settings.locale),
        theme: normalizeTheme(settings.theme),
        financeEnabled: Boolean(settings.financeEnabled),
        projectCategories,
      };
    }
    // Only write back when normalizing changed something (new install or new fields).
    if (!stored || !sameSettings(stored, settings)) {
      settings = withSavedCategories(settings, await putOne("settings", settings));
      if (stale()) return;
    }

    const accWithBalances = recomputeAccountBalances(acc2, tx2);

    set({
      tasks: t2.map(normalizeTask), projects: p2, goals: g2, sessions: ses2, tags: tg2, logs: lg2.map(normalizeLog),
      milestones: milestoneRows.map(normalizeMilestone), sprints: sprintRows,
      workLogs: workLogs.map(normalizeWorkLog), settings,
      accounts: accWithBalances, transactions: tx2, categories: cat2, budgets: bud2, savingsGoals: sg2,
      notes: n2,
      weeklyPlans: wp2, weekTemplates: wt2,
      loaded: true,
    });
    if (stale()) return;

    await get().materializeRecurring(guard);
    if (stale()) return;
    await get().materializeFinanceRecurring(guard);
  },

  upsertTask: async (patch) => {
    const now = Date.now();
    const existing = patch.id ? get().tasks.find((x) => x.id === patch.id) : undefined;
    const kind = patch.kind ?? existing?.kind ?? "task";
    const task: Task = {
      id: existing?.id ?? uid(),
      title: patch.title ?? existing?.title ?? "Untitled",
      description: patch.description ?? existing?.description,
      status: patch.status ?? existing?.status ?? "todo",
      priority: patch.priority ?? existing?.priority ?? "med",
      effort: patch.effort ?? existing?.effort,
      deadline: "deadline" in patch ? patch.deadline : existing?.deadline,
      projectId: patch.projectId === null ? undefined : (patch.projectId ?? existing?.projectId),
      goalId: patch.goalId ?? existing?.goalId,
      tagIds: patch.tagIds ?? existing?.tagIds ?? [],
      parentTaskId: "parentTaskId" in patch ? (patch.parentTaskId || undefined) : existing?.parentTaskId,
      dependsOnIds: patch.dependsOnIds ?? existing?.dependsOnIds ?? [],
      assigneeIds: patch.assigneeIds === null ? [] : (patch.assigneeIds ?? existing?.assigneeIds ?? []),
      kind,
      sprintId: "sprintId" in patch ? (patch.sprintId || undefined) : existing?.sprintId,
      points: kind === "subtask"
        ? undefined
        : ("points" in patch ? (patch.points ?? undefined) : existing?.points),
      createdBy: existing?.createdBy,
      recurrence: patch.recurrence ?? existing?.recurrence,
      recurrenceParentId: patch.recurrenceParentId ?? existing?.recurrenceParentId,
      archived: patch.archived ?? existing?.archived ?? false,
      completedAt:
        patch.status === "done"
          ? existing?.completedAt ?? now
          : patch.status
          ? undefined
          : existing?.completedAt,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    const saved = await putOne("tasks", {
      ...task,
      projectId: task.projectId ?? null,
      sprintId: task.sprintId ?? null,
      points: task.points ?? null,
      parentTaskId: task.parentTaskId ?? null,
      completedAt: task.completedAt ?? null,
    });
    const stored: Task = normalizeTask({
      ...task,
      createdBy: saved.createdBy ?? task.createdBy,
      assigneeIds: Array.isArray(saved.assigneeIds) ? saved.assigneeIds : task.assigneeIds,
      kind: saved.kind ?? task.kind,
      sprintId: saved.sprintId || undefined,
      points: saved.points ?? undefined,
    });
    set((s) => ({
      tasks: existing ? s.tasks.map((x) => (x.id === stored.id ? stored : x)) : [...s.tasks, stored],
    }));
    return stored;
  },

  deleteTask: async (id) => {
    await delOne("tasks", id);
    const subs = get().tasks.filter((t) => t.parentTaskId === id);
    for (const s of subs) await delOne("tasks", s.id);
    const gone = new Set([id, ...subs.map((s) => s.id)]);
    set((s) => ({
      tasks: s.tasks.filter((t) => !gone.has(t.id)),
      workLogs: s.workLogs.filter((entry) => !gone.has(entry.taskId)),
    }));
  },

  setTaskStatus: async (id, status) => {
    const t = get().tasks.find((x) => x.id === id);
    if (!t) return;
    await get().upsertTask({ ...t, status });
  },

  upsertProject: async (patch) => {
    const existing = patch.id ? get().projects.find((x) => x.id === patch.id) : undefined;
    const startDate = patch.startDate === null ? undefined : (patch.startDate ?? existing?.startDate);
    const targetDate = patch.targetDate === null ? undefined : (patch.targetDate ?? existing?.targetDate);
    const category = patch.category === null
      ? undefined
      : (typeof patch.category === "string" ? patch.category.trim() || undefined : existing?.category);
    const p: Project = {
      id: existing?.id ?? uid(),
      name: patch.name ?? existing?.name ?? "Untitled Project",
      description: patch.description ?? existing?.description,
      color: patch.color ?? existing?.color ?? "#d4a574",
      icon: patch.icon ?? existing?.icon,
      ...(category ? { category } : {}),
      managerId: patch.managerId === null ? undefined : (patch.managerId ?? existing?.managerId),
      memberIds: "memberIds" in patch ? patch.memberIds ?? existing?.memberIds ?? [] : existing?.memberIds,
      startDate,
      targetDate,
      pinned: patch.pinned ?? existing?.pinned ?? false,
      milestones: "milestones" in patch ? (patch.milestones ?? []) : existing?.milestones,
      archived: patch.archived ?? existing?.archived ?? false,
      createdAt: existing?.createdAt ?? Date.now(),
    };
    const saved = await putOne("projects", {
      ...p,
      category: category ?? null,
      startDate: patch.startDate === null ? null : p.startDate,
      targetDate: patch.targetDate === null ? null : p.targetDate,
    });
    const stored: Project = { ...p, userId: saved?.userId ?? existing?.userId };
    set((s) => ({ projects: existing ? s.projects.map((x) => (x.id === stored.id ? stored : x)) : [...s.projects, stored] }));
    return stored;
  },
  deleteProject: async (id) => {
    await delOne("projects", id);
    set((s) => ({
      projects: s.projects.filter((p) => p.id !== id),
      milestones: s.milestones.filter((item) => item.projectId !== id),
    }));
  },

  upsertMilestone: async (patch) => {
    const existing = patch.id ? get().milestones.find((item) => item.id === patch.id) : undefined;
    const now = Date.now();
    const milestone: Milestone = {
      id: existing?.id ?? patch.id ?? uid(),
      projectId: patch.projectId || existing?.projectId || "",
      title: patch.title ?? existing?.title ?? "",
      date: "date" in patch ? (patch.date ?? undefined) : existing?.date,
      done: patch.done ?? existing?.done ?? false,
      doneAt: patch.done === true ? (existing?.doneAt ?? now) : patch.done === false ? undefined : existing?.doneAt,
      sprintId: "sprintId" in patch ? (patch.sprintId || undefined) : existing?.sprintId,
      points: "points" in patch ? (patch.points ?? undefined) : existing?.points,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    const saved = await putOne("milestones", {
      id: milestone.id,
      projectId: milestone.projectId,
      title: milestone.title,
      done: !!milestone.done,
      date: milestone.date ?? null,
      sprintId: milestone.sprintId ?? null,
      points: milestone.points ?? null,
      doneAt: milestone.doneAt ?? null,
      createdAt: milestone.createdAt,
      updatedAt: milestone.updatedAt,
    });
    const stored = normalizeMilestone({
      ...milestone,
      done: !!saved.done,
      date: saved.date ?? undefined,
      sprintId: saved.sprintId || undefined,
      points: saved.points ?? undefined,
      doneAt: saved.doneAt ?? undefined,
    });
    set((s) => ({
      milestones: existing
        ? s.milestones.map((item) => (item.id === stored.id ? stored : item))
        : [...s.milestones, stored],
    }));
    return stored;
  },

  deleteMilestone: async (id) => {
    await delOne("milestones", id);
    set((s) => ({ milestones: s.milestones.filter((item) => item.id !== id) }));
  },

  replaceProjectMilestones: async (projectId, next) => {
    const current = get().milestones.filter((item) => item.projectId === projectId);
    const keep = new Set(next.map((item) => item.id));
    for (const item of current) {
      if (!keep.has(item.id)) await get().deleteMilestone(item.id);
    }
    for (const item of next) {
      await get().upsertMilestone({ ...item, projectId });
    }
  },

  upsertSprint: async (patch) => {
    const existing = patch.id ? get().sprints.find((item) => item.id === patch.id) : undefined;
    const now = Date.now();
    const sprint: Sprint = {
      id: existing?.id ?? uid(),
      name: patch.name ?? existing?.name ?? "Sprint",
      goal: patch.goal ?? existing?.goal,
      startDate: patch.startDate ?? existing?.startDate ?? now,
      endDate: patch.endDate ?? existing?.endDate ?? now,
      status: existing?.status ?? "planned",
      startedAt: existing?.startedAt,
      closedAt: existing?.closedAt,
      commitment: existing?.commitment,
      scopeLog: existing?.scopeLog,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    const saved = await putOne("sprints", sprint);
    const stored: Sprint = { ...sprint, ...saved, status: saved.status ?? sprint.status };
    set((s) => ({
      sprints: existing ? s.sprints.map((item) => (item.id === stored.id ? stored : item)) : [...s.sprints, stored],
    }));
    return stored;
  },

  deleteSprint: async (id) => {
    await delOne("sprints", id);
    const [tasks, milestones, sprints] = await Promise.all([
      getAll<Task>("tasks"),
      getAll<Milestone>("milestones"),
      getAll<Sprint>("sprints"),
    ]);
    set({
      tasks: tasks.map(normalizeTask),
      milestones: milestones.map(normalizeMilestone),
      sprints,
    });
  },

  startSprint: async (id) => {
    await sprintAction(id, "start");
    const [tasks, milestones, sprints] = await Promise.all([
      getAll<Task>("tasks"),
      getAll<Milestone>("milestones"),
      getAll<Sprint>("sprints"),
    ]);
    set({
      tasks: tasks.map(normalizeTask),
      milestones: milestones.map(normalizeMilestone),
      sprints,
    });
  },

  closeSprint: async (id, moveTo) => {
    await sprintAction(id, "close", { moveTo });
    const [tasks, milestones, sprints] = await Promise.all([
      getAll<Task>("tasks"),
      getAll<Milestone>("milestones"),
      getAll<Sprint>("sprints"),
    ]);
    set({
      tasks: tasks.map(normalizeTask),
      milestones: milestones.map(normalizeMilestone),
      sprints,
    });
  },

  upsertGoal: async (patch) => {
    const existing = patch.id ? get().goals.find((x) => x.id === patch.id) : undefined;
    const start = patch.startDate ?? existing?.startDate ?? Date.now();
    const dur = patch.durationDays ?? existing?.durationDays ?? 30;
    const g: Goal = {
      id: existing?.id ?? uid(),
      title: patch.title ?? existing?.title ?? "Untitled Goal",
      description: patch.description ?? existing?.description,
      durationDays: dur,
      startDate: start,
      endDate: patch.endDate ?? existing?.endDate ?? addDays(start, dur).getTime(),
      linkedTaskIds: patch.linkedTaskIds ?? existing?.linkedTaskIds ?? [],
      createdAt: existing?.createdAt ?? Date.now(),
    };
    await putOne("goals", g);
    set((s) => ({ goals: existing ? s.goals.map((x) => (x.id === g.id ? g : x)) : [...s.goals, g] }));
    return g;
  },
  deleteGoal: async (id) => {
    await delOne("goals", id);
    set((s) => ({ goals: s.goals.filter((g) => g.id !== id) }));
  },

  addSession: async (s) => {
    const ses: Session = { id: uid(), ...s };
    await putOne("sessions", ses);
    set((st) => ({ sessions: [...st.sessions, ses] }));
    return ses;
  },

  updateSession: async (id, patch) => {
    const cur = get().sessions.find((x) => x.id === id);
    if (!cur) return;
    const next: Session = { ...cur, ...patch, id: cur.id };
    await putOne("sessions", next);
    set((st) => ({ sessions: st.sessions.map((x) => (x.id === id ? next : x)) }));
  },

  deleteSession: async (id) => {
    await delOne("sessions", id);
    set((st) => ({ sessions: st.sessions.filter((x) => x.id !== id) }));
  },

  adjustDayFocus: async (date, deltaMinutes, note) => {
    if (!deltaMinutes) return;
    const noon = new Date(date);
    noon.setHours(12, 0, 0, 0);
    const ts = noon.getTime();
    const ses: Session = {
      id: uid(),
      startTime: ts,
      endTime: ts + Math.round(deltaMinutes * 60_000),
      duration: Math.round(deltaMinutes * 60),
      type: "focus",
      notes: note ?? "__adjustment",
    };
    await putOne("sessions", ses);
    set((st) => ({ sessions: [...st.sessions, ses] }));
  },

  setDayFocus: async (date, totalMinutes) => {
    const s = startOfDay(date).getTime();
    const e = s + 86_399_999;
    const current = get().sessions.filter(
      (x) => x.type === "focus" && x.startTime >= s && x.startTime <= e
    );
    const currentMin = current.reduce((a, x) => a + x.duration, 0) / 60;
    const delta = totalMinutes - currentMin;
    if (Math.abs(delta) < 0.01) return;
    await get().adjustDayFocus(date, delta, "__adjustment");
  },

  upsertTag: async (patch) => {
    const existing = patch.id ? get().tags.find((x) => x.id === patch.id) : undefined;
    const t: Tag = {
      id: existing?.id ?? uid(),
      name: patch.name ?? existing?.name ?? "tag",
      color: patch.color ?? existing?.color ?? "#d4a574",
    };
    await putOne("tags", t);
    set((s) => ({ tags: existing ? s.tags.map((x) => (x.id === t.id ? t : x)) : [...s.tags, t] }));
    return t;
  },
  deleteTag: async (id) => {
    await delOne("tags", id);
    set((s) => ({ tags: s.tags.filter((t) => t.id !== id) }));
  },

  upsertLog: async (patch) => {
    const existing = patch.id ? get().logs.find((x) => x.id === patch.id) : undefined;
    const l: LogEntry = {
      id: existing?.id ?? uid(),
      date: patch.date ?? existing?.date ?? format(new Date(), "yyyy-MM-dd"),
      content: patch.content ?? existing?.content ?? "",
      relatedTaskIds: "relatedTaskIds" in patch ? taskIdsOf(patch) : taskIdsOf(existing),
      // null (not undefined) so a cleared mood or energy is stored. JSON drops undefined keys.
      mood: (("mood" in patch ? scaleOrEmpty(patch.mood) : existing?.mood) ?? null) as LogEntry["mood"],
      energy: (("energy" in patch ? scaleOrEmpty(patch.energy) : existing?.energy) ?? null) as LogEntry["energy"],
      createdAt: existing?.createdAt ?? Date.now(),
      adminNote: existing?.adminNote,
      adminNoteAt: existing?.adminNoteAt,
      adminNoteBy: existing?.adminNoteBy,
    };
    await putOne("logs", l);
    set((s) => ({ logs: existing ? s.logs.map((x) => (x.id === l.id ? l : x)) : [...s.logs, l] }));
    return l;
  },
  deleteLog: async (id) => {
    await delOne("logs", id);
    set((s) => ({ logs: s.logs.filter((l) => l.id !== id) }));
  },

  upsertWorkLog: async (patch) => {
    const existing = patch.id ? get().workLogs.find((x) => x.id === patch.id) : undefined;
    const minutes = "minutes" in patch ? patch.minutes : existing?.minutes;
    const entry: WorkLog = {
      id: existing?.id ?? uid(),
      taskId: patch.taskId ?? existing?.taskId ?? "",
      date: patch.date ?? existing?.date ?? format(new Date(), "yyyy-MM-dd"),
      content: patch.content ?? existing?.content ?? "",
      minutes: minutes == null ? null : Number(minutes),
      authorId: existing?.authorId,
      createdAt: existing?.createdAt ?? Date.now(),
      updatedAt: Date.now(),
    };
    const saved = await putOne("workLogs", entry);
    const next = normalizeWorkLog(saved);
    set((s) => ({
      workLogs: existing ? s.workLogs.map((x) => (x.id === next.id ? next : x)) : [...s.workLogs, next],
    }));
    return next;
  },
  deleteWorkLog: async (id) => {
    await delOne("workLogs", id);
    set((s) => ({ workLogs: s.workLogs.filter((entry) => entry.id !== id) }));
  },

  updateSettings: async (patch) => {
    const next = { ...get().settings, ...patch, id: "global" as const };
    const saved = withSavedCategories(next, await putOne("settings", next));
    set({ settings: saved });
    return saved;
  },

  addProjectCategory: async (name) => {
    const trimmed = name.trim();
    if (!trimmed) return false;
    const current = get().settings.projectCategories;
    if (current.some((item) => item.name.toLowerCase() === trimmed.toLowerCase())) return false;
    const added = projectCategoryFor(trimmed);
    if (added.managed) delete added.managed;
    try {
      await get().updateSettings({ projectCategories: [...current, added] });
    } catch {
      return false;
    }
    return get().settings.projectCategories.some((item) => !item.managed && item.name.toLowerCase() === trimmed.toLowerCase());
  },

  renameProjectCategory: async (from, to) => {
    const nextName = to.trim();
    if (!nextName) return false;
    const current = get().settings.projectCategories;
    const index = current.findIndex((item) => item.name === from);
    if (index < 0) return false;
    const item = current[index];
    if (item.managed && (viewUserId() || authState().user?.role !== "admin")) return false;
    if (current.some((entry, itemIndex) => itemIndex !== index && entry.name.toLowerCase() === nextName.toLowerCase())) {
      return false;
    }
    const managedName = current.find((entry) => entry.managed)?.name;
    if (!item.managed && managedName && managedName.toLowerCase() === nextName.toLowerCase()) return false;
    const projectCategories = current.map((entry, itemIndex) => (
      itemIndex === index ? { ...entry, name: nextName } : entry
    ));
    if (item.managed) {
      try {
        await get().updateSettings({ projectCategories });
        const projects = await getAll<Project>("projects");
        set({ projects });
      } catch {
        return false;
      }
      return get().settings.projectCategories.some((entry) => entry.managed && entry.name === nextName);
    }
    if (item.name !== nextName) {
      const owner = workspaceOwnerId();
      const affected = get().projects.filter((project) => project.category === from && project.userId === owner);
      for (const project of affected) {
        await get().upsertProject({ id: project.id, category: nextName });
      }
    }
    await get().updateSettings({ projectCategories });
    return true;
  },

  removeProjectCategory: async (name) => {
    const current = get().settings.projectCategories;
    const item = current.find((entry) => entry.name === name);
    if (!item || item.managed) return;
    const owner = workspaceOwnerId();
    const affected = get().projects.filter((project) => project.category === name && project.userId === owner);
    for (const project of affected) {
      await get().upsertProject({ id: project.id, category: null });
    }
    await get().updateSettings({
      projectCategories: get().settings.projectCategories.filter((entry) => entry.name !== name),
    });
  },

  materializeRecurring: async (guard) => {
    const tasks = get().tasks;
    const templates = tasks.filter((t) => t.recurrence && t.recurrence.freq !== "none" && !t.recurrenceParentId);
    if (templates.length === 0 || loadMoved(guard)) return;
    const horizonDays = 14;
    const today = startOfDay(new Date());
    for (const tpl of templates) {
      const r = tpl.recurrence as Recurrence;
      for (let i = 0; i < horizonDays; i++) {
        const day = addDays(today, i);
        let shouldCreate = false;
        if (r.freq === "daily") shouldCreate = true;
        else if (r.freq === "weekly" && r.weekdays?.includes(day.getDay())) shouldCreate = true;
        else if (r.freq === "custom" && r.intervalDays) {
          const diff = Math.floor((day.getTime() - startOfDay(tpl.createdAt).getTime()) / 86400000);
          shouldCreate = diff >= 0 && diff % r.intervalDays === 0;
        }
        if (!shouldCreate) continue;
        const dayStr = format(day, "yyyy-MM-dd");
        const exists = tasks.some(
          (t) => t.recurrenceParentId === tpl.id && t.deadline && format(t.deadline, "yyyy-MM-dd") === dayStr
        );
        if (exists) continue;
        if (loadMoved(guard)) return;
        await get().upsertTask({
          title: tpl.title,
          description: tpl.description,
          status: "todo",
          priority: tpl.priority,
          effort: tpl.effort,
          deadline: day.getTime(),
          projectId: tpl.projectId,
          goalId: tpl.goalId,
          tagIds: tpl.tagIds,
          assigneeIds: tpl.assigneeIds,
          kind: tpl.kind ?? "task",
          parentTaskId: tpl.parentTaskId ?? null,
          recurrenceParentId: tpl.id,
        });
      }
    }
  },

  upsertAccount: async (patch) => {
    const existing = patch.id ? get().accounts.find((x) => x.id === patch.id) : undefined;
    const a: Account = {
      id: existing?.id ?? uid(),
      name: patch.name ?? existing?.name ?? "Account",
      type: patch.type ?? existing?.type ?? "cash",
      initialBalance: patch.initialBalance ?? existing?.initialBalance ?? 0,
      balance: 0,
      currency: patch.currency ?? existing?.currency ?? "USD",
      color: patch.color ?? existing?.color ?? "#d4a574",
      archived: patch.archived ?? existing?.archived ?? false,
      createdAt: existing?.createdAt ?? Date.now(),
    };
    await putOne("accounts", a);
    set((s) => {
      const accounts = existing ? s.accounts.map((x) => (x.id === a.id ? a : x)) : [...s.accounts, a];
      return { accounts: recomputeAccountBalances(accounts, s.transactions) };
    });
    return a;
  },
  deleteAccount: async (id) => {
    await delOne("accounts", id);
    set((s) => ({ accounts: s.accounts.filter((x) => x.id !== id) }));
  },

  upsertTransaction: async (patch) => {
    const existing = patch.id ? get().transactions.find((x) => x.id === patch.id) : undefined;
    const t: Transaction = {
      id: existing?.id ?? uid(),
      type: patch.type ?? existing?.type ?? "expense",
      amount: Math.abs(patch.amount ?? existing?.amount ?? 0),
      categoryId: patch.categoryId ?? existing?.categoryId,
      accountId: patch.accountId ?? existing?.accountId ?? "",
      toAccountId: patch.toAccountId ?? existing?.toAccountId,
      date: patch.date ?? existing?.date ?? Date.now(),
      note: patch.note ?? existing?.note,
      relatedTaskId: patch.relatedTaskId ?? existing?.relatedTaskId,
      relatedGoalId: patch.relatedGoalId ?? existing?.relatedGoalId,
      recurrence: patch.recurrence ?? existing?.recurrence,
      recurrenceParentId: patch.recurrenceParentId ?? existing?.recurrenceParentId,
      createdAt: existing?.createdAt ?? Date.now(),
    };
    await putOne("transactions", t);
    set((s) => {
      const transactions = existing ? s.transactions.map((x) => (x.id === t.id ? t : x)) : [...s.transactions, t];
      return { transactions, accounts: recomputeAccountBalances(s.accounts, transactions) };
    });
    return t;
  },
  deleteTransaction: async (id) => {
    await delOne("transactions", id);
    set((s) => {
      const transactions = s.transactions.filter((x) => x.id !== id);
      return { transactions, accounts: recomputeAccountBalances(s.accounts, transactions) };
    });
  },

  upsertCategory: async (patch) => {
    const existing = patch.id ? get().categories.find((x) => x.id === patch.id) : undefined;
    const c: Category = {
      id: existing?.id ?? uid(),
      name: patch.name ?? existing?.name ?? "Category",
      type: patch.type ?? existing?.type ?? "expense",
      parentCategoryId: patch.parentCategoryId ?? existing?.parentCategoryId,
      color: patch.color ?? existing?.color ?? "#d4a574",
      icon: patch.icon ?? existing?.icon,
      createdAt: existing?.createdAt ?? Date.now(),
    };
    await putOne("categories", c);
    set((s) => ({ categories: existing ? s.categories.map((x) => (x.id === c.id ? c : x)) : [...s.categories, c] }));
    return c;
  },
  deleteCategory: async (id) => {
    await delOne("categories", id);
    // Cascade: also delete child categories
    const children = get().categories.filter((c) => c.parentCategoryId === id);
    for (const child of children) await delOne("categories", child.id);
    set((s) => ({ categories: s.categories.filter((c) => c.id !== id && c.parentCategoryId !== id) }));
  },

  upsertBudget: async (patch) => {
    const existing = patch.id ? get().budgets.find((x) => x.id === patch.id) : undefined;
    const b: Budget = {
      id: existing?.id ?? uid(),
      categoryId: patch.categoryId ?? existing?.categoryId ?? "",
      limitAmount: patch.limitAmount ?? existing?.limitAmount ?? 0,
      period: patch.period ?? existing?.period ?? "monthly",
      startDate: patch.startDate ?? existing?.startDate ?? Date.now(),
      createdAt: existing?.createdAt ?? Date.now(),
    };
    await putOne("budgets", b);
    set((s) => ({ budgets: existing ? s.budgets.map((x) => (x.id === b.id ? b : x)) : [...s.budgets, b] }));
    return b;
  },
  deleteBudget: async (id) => {
    await delOne("budgets", id);
    set((s) => ({ budgets: s.budgets.filter((b) => b.id !== id) }));
  },

  upsertSavingsGoal: async (patch) => {
    const existing = patch.id ? get().savingsGoals.find((x) => x.id === patch.id) : undefined;
    const g: SavingsGoal = {
      id: existing?.id ?? uid(),
      title: patch.title ?? existing?.title ?? "Savings Goal",
      targetAmount: patch.targetAmount ?? existing?.targetAmount ?? 0,
      currentAmount: patch.currentAmount ?? existing?.currentAmount ?? 0,
      currency: patch.currency ?? existing?.currency ?? "USD",
      deadline: patch.deadline ?? existing?.deadline,
      linkedGoalId: patch.linkedGoalId ?? existing?.linkedGoalId,
      accountId: patch.accountId ?? existing?.accountId,
      color: patch.color ?? existing?.color ?? "#90b890",
      createdAt: existing?.createdAt ?? Date.now(),
    };
    await putOne("savingsGoals", g);
    set((s) => ({ savingsGoals: existing ? s.savingsGoals.map((x) => (x.id === g.id ? g : x)) : [...s.savingsGoals, g] }));
    return g;
  },
  deleteSavingsGoal: async (id) => {
    await delOne("savingsGoals", id);
    set((s) => ({ savingsGoals: s.savingsGoals.filter((g) => g.id !== id) }));
  },

  recomputeBalances: () => {
    set((s) => ({ accounts: recomputeAccountBalances(s.accounts, s.transactions) }));
  },

  resetFinance: async () => {
    await clearStore("transactions");
    const resetAccounts = get().accounts.map((a) => ({
      ...a, balance: a.initialBalance,
    }));
    for (const a of resetAccounts) {
      await putOne("accounts", a);
    }
    set({ transactions: [], accounts: resetAccounts });
  },

  materializeFinanceRecurring: async (guard) => {
    const txs = get().transactions;
    const templates = txs.filter((t) => t.recurrence && t.recurrence.freq !== "none" && !t.recurrenceParentId);
    if (templates.length === 0 || loadMoved(guard)) return;
    const now = Date.now();
    for (const tpl of templates) {
      const r = tpl.recurrence as FinanceRecurrence;
      let next = nextOccurrence(tpl.date, r);
      // generate occurrences up to today
      let safety = 240;
      while (next <= now && safety-- > 0) {
        if (r.until && next > r.until) break;
        const exists = txs.some((t) => t.recurrenceParentId === tpl.id && Math.abs(t.date - next) < 60_000);
        if (!exists) {
          if (loadMoved(guard)) return;
          await get().upsertTransaction({
            type: tpl.type,
            amount: tpl.amount,
            categoryId: tpl.categoryId,
            accountId: tpl.accountId,
            toAccountId: tpl.toAccountId,
            date: next,
            note: tpl.note,
            relatedTaskId: tpl.relatedTaskId,
            relatedGoalId: tpl.relatedGoalId,
            recurrenceParentId: tpl.id,
          });
        }
        next = nextOccurrence(next, r);
      }
    }
  },

  upsertNote: async (patch) => {
    const now = Date.now();
    const existing = patch.id ? get().notes.find((x) => x.id === patch.id) : undefined;
    const n: Note = {
      id: existing?.id ?? uid(),
      title: patch.title ?? existing?.title ?? "Untitled",
      content: patch.content ?? existing?.content ?? "",
      type: patch.type ?? existing?.type ?? "text",
      status: patch.status ?? existing?.status ?? "active",
      category: patch.category ?? existing?.category,
      tagIds: patch.tagIds ?? existing?.tagIds ?? [],
      priority: patch.priority ?? existing?.priority,
      favorite: patch.favorite ?? existing?.favorite ?? false,
      pinned: patch.pinned ?? existing?.pinned ?? false,
      color: patch.color ?? existing?.color,
      icon: patch.icon ?? existing?.icon,
      projectId: patch.projectId ?? existing?.projectId,
      language: patch.language ?? existing?.language,
      attachments: patch.attachments ?? existing?.attachments ?? [],
      isTemplate: patch.isTemplate ?? existing?.isTemplate ?? false,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      trashedAt: patch.status === "trashed" ? (existing?.trashedAt ?? now) : (patch.status ? undefined : existing?.trashedAt),
    };
    await putOne("notes", n);
    set((s) => ({
      notes: existing ? s.notes.map((x) => (x.id === n.id ? n : x)) : [...s.notes, n],
    }));
    return n;
  },
  deleteNote: async (id) => {
    await delOne("notes", id);
    set((s) => ({ notes: s.notes.filter((n) => n.id !== id) }));
  },
  trashNote: async (id) => {
    const n = get().notes.find((x) => x.id === id);
    if (!n) return;
    await get().upsertNote({ ...n, status: "trashed" });
  },
  restoreNote: async (id) => {
    const n = get().notes.find((x) => x.id === id);
    if (!n) return;
    await get().upsertNote({ ...n, status: "active" });
  },

  upsertWeeklyPlan: async (patch) => {
    const existing = patch.id ? get().weeklyPlans.find((x) => x.id === patch.id) : undefined;
    const now = Date.now();
    const p: WeeklyPlan = {
      id: existing?.id ?? (patch.weekStart ? `week-${format(new Date(patch.weekStart), "yyyy-MM-dd")}` : uid()),
      weekStart: patch.weekStart ?? existing?.weekStart ?? startOfDay(new Date()).getTime(),
      intention: patch.intention ?? existing?.intention ?? "",
      goals: patch.goals ?? existing?.goals ?? [],
      categories: patch.categories ?? existing?.categories ?? DEFAULT_WEEK_CATEGORIES,
      categoryNotes: patch.categoryNotes ?? existing?.categoryNotes ?? {},
      notes: patch.notes ?? existing?.notes ?? "",
      reflection: "reflection" in patch ? patch.reflection : existing?.reflection,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    await putOne("weeklyPlans", p);
    set((s) => ({
      weeklyPlans: existing ? s.weeklyPlans.map((x) => (x.id === p.id ? p : x)) : [...s.weeklyPlans, p],
    }));
    return p;
  },
  deleteWeeklyPlan: async (id) => {
    await delOne("weeklyPlans", id);
    set((s) => ({ weeklyPlans: s.weeklyPlans.filter((x) => x.id !== id) }));
  },

  upsertWeekTemplate: async (patch) => {
    const existing = patch.id ? get().weekTemplates.find((x) => x.id === patch.id) : undefined;
    const t: WeekTemplate = {
      id: existing?.id ?? uid(),
      name: patch.name ?? existing?.name ?? "Untitled Template",
      days: patch.days ?? existing?.days ?? [],
      createdAt: existing?.createdAt ?? Date.now(),
    };
    await putOne("weekTemplates", t);
    set((s) => ({
      weekTemplates: existing ? s.weekTemplates.map((x) => (x.id === t.id ? t : x)) : [...s.weekTemplates, t],
    }));
    return t;
  },
  deleteWeekTemplate: async (id) => {
    await delOne("weekTemplates", id);
    set((s) => ({ weekTemplates: s.weekTemplates.filter((x) => x.id !== id) }));
  },

  applyWeekTemplate: async (templateId, weekStart) => {
    const tpl = get().weekTemplates.find((t) => t.id === templateId);
    if (!tpl) return;
    const sun = startOfDay(new Date(weekStart));
    for (const day of tpl.days) {
      const dayDate = addDays(sun, day.dayOfWeek);
      for (const t of day.tasks) {
        const deadline = new Date(dayDate);
        deadline.setHours(23, 59, 0, 0);
        await get().upsertTask({
          title: t.title,
          effort: t.effort,
          priority: t.priority,
          projectId: t.projectId,
          tagIds: t.tagIds,
          deadline: deadline.getTime(),
        });
      }
    }
  },
}));

function nextOccurrence(from: number, r: FinanceRecurrence): number {
  const d = new Date(from);
  switch (r.freq) {
    case "daily": return addDays(d, r.intervalDays ?? 1).getTime();
    case "weekly": return addWeeks(d, 1).getTime();
    case "monthly": return addMonths(d, 1).getTime();
    case "yearly": return addYears(d, 1).getTime();
    default: return isAfter(d, new Date()) ? d.getTime() : Date.now() + 86400000;
  }
}



