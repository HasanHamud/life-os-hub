import type { ThemeId } from "./theme";

export type TaskStatus = "backlog" | "todo" | "in_progress" | "blocked" | "done";
export type WorkItemKind = "story" | "task" | "subtask" | "bug";
export type SprintStatus = "planned" | "active" | "closed";
export type Priority = "low" | "med" | "high" | "urgent";
export type BlockType = "work" | "freelance" | "personal" | "studies" | "university";
export type SessionType = "focus" | "break";
export type RecurrenceFreq = "none" | "daily" | "weekly" | "custom";

export interface Recurrence {
  freq: RecurrenceFreq;
  intervalDays?: number; // for custom
  weekdays?: number[]; // 0-6 (0=Sun) for weekly
  until?: number; // timestamp
}

export interface Task {
  id: string;
  title: string;
  description?: string;
  status: TaskStatus;
  priority: Priority;
  effort?: number; // minutes estimate
  deadline?: number; // timestamp
  projectId?: string;
  goalId?: string;
  tagIds: string[];
  parentTaskId?: string;
  dependsOnIds?: string[];
  assigneeIds?: string[];
  kind?: WorkItemKind;
  sprintId?: string;
  points?: number;
  createdBy?: string;
  recurrence?: Recurrence;
  recurrenceParentId?: string; // if generated from a recurring template
  archived?: boolean;
  completedAt?: number;
  createdAt: number;
  updatedAt: number;
}

export const PROJECT_CATEGORY_PRESETS = ["Work", "Freelance", "Personal", "Studies", "University"] as const;

export interface ProjectCategory {
  name: string;
  icon: string;
  color: string;
  managed?: boolean;
}

export interface Milestone {
  id: string;
  projectId: string;
  title: string;
  date?: number;
  done?: boolean;
  doneAt?: number;
  sprintId?: string;
  points?: number;
  createdAt: number;
  updatedAt: number;
}

export interface SprintCommitment {
  itemType: "task" | "milestone";
  itemId: string;
  points: number | null;
}

export interface SprintScopeEvent {
  at: number;
  action: "add" | "remove" | "repoint" | "complete" | "reopen";
  itemType: "task" | "milestone";
  itemId: string;
  points: number | null;
}

export interface Sprint {
  id: string;
  name: string;
  goal?: string;
  startDate: number;
  endDate: number;
  status: SprintStatus;
  startedAt?: number;
  closedAt?: number;
  commitment?: SprintCommitment[];
  scopeLog?: SprintScopeEvent[];
  createdAt: number;
  updatedAt: number;
}

export interface Project {
  id: string;
  name: string;
  description?: string;
  color?: string;
  icon?: string;
  category?: string;
  managerId?: string;
  memberIds?: string[];
  startDate?: number;
  targetDate?: number;
  pinned?: boolean;
  milestones?: Milestone[];
  archived?: boolean;
  createdAt: number;
  userId?: string;
}

export interface Goal {
  id: string;
  title: string;
  description?: string;
  durationDays: 30 | 60 | 90 | number;
  startDate: number;
  endDate: number;
  linkedTaskIds: string[];
  createdAt: number;
}

export interface Session {
  id: string;
  taskId?: string;
  projectId?: string;
  startTime: number;
  endTime: number;
  duration: number; // seconds
  type: SessionType;
  notes?: string;
}

export interface Tag {
  id: string;
  name: string;
  color: string;
}

export interface WorkLog {
  id: string;
  taskId: string;
  date: string; // YYYY-MM-DD
  content: string;
  minutes?: number | null;
  authorId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface LogEntry {
  id: string;
  date: string; // YYYY-MM-DD
  content: string;
  relatedTaskIds: string[];
  /** Older rows stored a single task here. Read fallback only. */
  relatedTaskId?: string;
  mood?: 1 | 2 | 3 | 4 | 5;
  energy?: 1 | 2 | 3 | 4 | 5;
  createdAt: number;
  adminNote?: string;
  adminNoteAt?: number;
  adminNoteBy?: string;
}

export interface Snapshot {
  id: string;
  name: string;
  createdAt: number;
  data: string; // JSON
}

export type Currency = "USD" | "LBP";

export type NoteType =
  | "text" | "checklist" | "code" | "idea" | "meeting" | "doc" | "sql" | "api";
export type NoteStatus = "draft" | "active" | "archived" | "trashed";
export type NotePriority = "low" | "med" | "high";

export interface NoteAttachment {
  id: string;
  name: string;
  mime: string;
  dataUrl: string; // base64 data URL stored locally
  size: number;
  addedAt: number;
}

export interface Note {
  id: string;
  title: string;
  content: string; // markdown
  type: NoteType;
  status: NoteStatus;
  category?: string;
  tagIds: string[];
  priority?: NotePriority;
  favorite?: boolean;
  pinned?: boolean;
  color?: string;
  icon?: string;
  projectId?: string;
  language?: string; // for code/sql notes
  attachments?: NoteAttachment[];
  isTemplate?: boolean;
  createdAt: number;
  updatedAt: number;
  trashedAt?: number;
}

export const DEFAULT_WEEK_CATEGORIES = ["Work", "Freelance", "Personal", "Studies", "University"];

export interface WeeklyPlan {
  id: string;
  weekStart: number;
  intention: string;
  goals: string[];
  categories: string[];
  categoryNotes: Record<string, string>;
  notes: string;
  reflection?: string;
  createdAt: number;
  updatedAt: number;
}

export interface WeekTemplateDayBlock {
  startHour: number;
  startMin: number;
  durationMin: number;
  type: BlockType;
  title: string;
}

export interface WeekTemplateDayTask {
  title: string;
  effort?: number;
  priority: Priority;
  projectId?: string;
  tagIds: string[];
}

export interface WeekTemplateDay {
  dayOfWeek: number; // 0=Sun, 6=Sat
  blocks: WeekTemplateDayBlock[];
  tasks: WeekTemplateDayTask[];
}

export interface WeekTemplate {
  id: string;
  name: string;
  days: WeekTemplateDay[];
  createdAt: number;
}

export type LocaleId = "en" | "ar";

export interface Settings {
  id: "global";
  locale: LocaleId;
  theme: ThemeId;
  pomodoroFocus: number; // minutes
  pomodoroBreak: number;
  pomodoroLongBreak: number;
  pomodoroLongEvery: number;
  notificationsEnabled: boolean;
  workdayStart: number; // hour 0-23
  workdayEnd: number;
  // Multi-currency
  baseCurrency: Currency; // currency totals are reported in
  usdToLbpRate: number; // how many LBP for 1 USD (e.g. 90000)
  financeEnabled: boolean;
  projectCategories: ProjectCategory[];
}