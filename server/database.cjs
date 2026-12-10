const { AsyncLocalStorage } = require("async_hooks");
const crypto = require("crypto");
const Database = require("better-sqlite3");
const fs = require("fs");
const os = require("os");
const path = require("path");
const auth = require("./auth.cjs");

const userScope = new AsyncLocalStorage();
const SESSION_MS = 14 * 24 * 60 * 60 * 1000;
let dummyPassword = null;

let db;
let snapshotChain = Promise.resolve();
let lastSnapshotStamp = null;
let snapshotLockWarned = false;

function candidateDataDirs() {
  if (process.platform === "win32") {
    const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
    return [path.join(appData, "life-os-hub"), path.join(appData, "Life OS Hub")];
  }
  if (process.platform === "darwin") {
    const base = path.join(os.homedir(), "Library", "Application Support");
    return [path.join(base, "life-os-hub"), path.join(base, "Life OS Hub")];
  }
  const config = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  return [path.join(config, "life-os-hub"), path.join(config, "Life OS Hub")];
}

function getDataDir() {
  const existing = candidateDataDirs()
    .map((dir) => ({ dir, file: path.join(dir, "life-os.db") }))
    .filter((entry) => fs.existsSync(entry.file))
    .sort((a, b) => fs.statSync(b.file).mtimeMs - fs.statSync(a.file).mtimeMs);
  return existing[0]?.dir || candidateDataDirs()[0];
}

function getDbPath() {
  if (process.env.LIFE_OS_DB) return path.resolve(process.env.LIFE_OS_DB);
  return path.join(getDataDir(), "life-os.db");
}

function getSnapshotPath() {
  if (process.env.LIFE_OS_SNAPSHOT) return path.resolve(process.env.LIFE_OS_SNAPSHOT);
  if (process.env.LIFE_OS_DB) return null;
  return path.join(__dirname, "..", "data", "life-os.db");
}

function fileStamp(file) {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return 0;
  }
}

function liveDbStamp() {
  const dbPath = getDbPath();
  return `${fileStamp(dbPath)}:${fileStamp(`${dbPath}-wal`)}`;
}

function removeSidecars(file) {
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    try {
      fs.rmSync(file + suffix, { force: true });
    } catch {}
  }
}

function replaceSnapshot(tmp, dest) {
  try {
    fs.renameSync(tmp, dest);
    return;
  } catch (renameError) {
    if (!fs.existsSync(dest)) throw renameError;
    const bak = `${dest}.bak`;
    try {
      if (fs.existsSync(bak)) fs.rmSync(bak, { force: true });
      fs.renameSync(dest, bak);
      fs.renameSync(tmp, dest);
      try { fs.rmSync(bak, { force: true }); } catch {}
      return;
    } catch (error) {
      if (!fs.existsSync(dest) && fs.existsSync(bak)) {
        try { fs.renameSync(bak, dest); } catch {}
      }
      const code = error.code || renameError.code;
      if (code === "EBUSY" || code === "EPERM" || code === "EACCES") {
        const locked = new Error(`Could not refresh ${dest}. Close the SQLite tool and the next refresh will try again.`);
        locked.code = "SNAPSHOT_LOCKED";
        throw locked;
      }
      throw error;
    }
  }
}

async function writeSnapshotNow(options = {}) {
  const dest = getSnapshotPath();
  if (!dest) return { skipped: true };
  if (!db) throw new Error("Database is not open");

  const stamp = liveDbStamp();
  if (!options.force && options.ifChanged && stamp === lastSnapshotStamp) {
    return { unchanged: true, path: dest };
  }

  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.tmp`;
  removeSidecars(tmp);
  fs.rmSync(tmp, { force: true });

  try {
    await db.backup(tmp);
    const copy = new Database(tmp);
    try {
      const mode = copy.pragma("journal_mode = DELETE", { simple: true });
      if (mode !== "delete") throw new Error(`Snapshot journal mode is ${mode}`);
    } finally {
      copy.close();
    }
    removeSidecars(tmp);
    replaceSnapshot(tmp, dest);
    removeSidecars(dest);
  } catch (error) {
    removeSidecars(tmp);
    fs.rmSync(tmp, { force: true });
    if (error && error.code === "SNAPSHOT_LOCKED") {
      if (!snapshotLockWarned) {
        console.warn(`[database] ${error.message}`);
        snapshotLockWarned = true;
      }
      return { locked: true, path: dest };
    }
    throw error;
  }

  snapshotLockWarned = false;
  lastSnapshotStamp = stamp;
  return { path: dest };
}

function writeSnapshot(options) {
  const run = snapshotChain.then(() => writeSnapshotNow(options));
  snapshotChain = run.then(() => {}, () => {});
  return run;
}

function assertStore(store) {
  if (!TABLES.includes(store)) throw new Error("Unknown store");
}

function assertIdent(name) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error("Invalid column");
}

const TABLES = [
  "tasks", "workLogs", "projects", "milestones", "sprints", "goals", "sessions", "tags", "logs", "settings",
  "accounts", "transactions", "categories", "budgets", "savingsGoals", "notes",
  "concepts", "insights", "problems", "learningSessions", "rotationEntries",
  "weeklyPlans", "weekTemplates", "snapshots",
];

const FINANCE_STORES = ["accounts", "transactions", "categories", "budgets", "savingsGoals"];

const TABLE_SCHEMAS = {
  tasks: `create table if not exists tasks (
    id text primary key,
    title text not null default 'Untitled',
    description text,
    status text not null default 'todo',
    priority text not null default 'med',
    effort integer,
    deadline real,
    projectId text,
    goalId text,
    tagIds text default '[]',
    parentTaskId text,
    dependsOnIds text default '[]',
    assigneeId text,
    assigneeIds text default '[]',
    recurrence text,
    recurrenceParentId text,
    archived integer default 0,
    completedAt real,
    createdAt real not null,
    updatedAt real not null
  )`,
  workLogs: `create table if not exists workLogs (
    id text primary key,
    taskId text not null,
    date text not null,
    content text not null default '',
    minutes integer,
    authorId text,
    createdAt real not null,
    updatedAt real not null
  )`,
  projects: `create table if not exists projects (
    id text primary key,
    name text not null default 'Untitled Project',
    description text,
    color text default '#d4a574',
    category text,
    managerId text,
    archived integer default 0,
    createdAt real not null,
    icon text,
    startDate real,
    targetDate real,
    pinned integer default 0,
    milestones text
  )`,
  milestones: `create table if not exists milestones (
    id text primary key,
    projectId text not null,
    title text not null default '',
    date real,
    done integer default 0,
    doneAt real,
    sprintId text,
    points integer,
    createdAt real not null,
    updatedAt real not null
  )`,
  sprints: `create table if not exists sprints (
    id text primary key,
    name text not null default 'Sprint',
    goal text,
    startDate real not null,
    endDate real not null,
    status text not null default 'planned',
    startedAt real,
    closedAt real,
    commitment text,
    scopeLog text,
    createdAt real not null,
    updatedAt real not null
  )`,
  goals: `create table if not exists goals (
    id text primary key,
    title text not null default 'Untitled Goal',
    description text,
    durationDays integer not null default 30,
    startDate real not null,
    endDate real not null,
    linkedTaskIds text default '[]',
    createdAt real not null
  )`,
  sessions: `create table if not exists sessions (
    id text primary key,
    taskId text,
    projectId text,
    startTime real not null,
    endTime real not null,
    duration integer not null,
    type text not null,
    notes text
  )`,
  tags: `create table if not exists tags (
    id text primary key,
    name text not null,
    color text not null default '#d4a574'
  )`,
  logs: `create table if not exists logs (
    id text primary key,
    date text not null,
    content text not null default '',
    relatedTaskId text,
    relatedTaskIds text,
    mood integer,
    energy integer,
    createdAt real not null
  )`,
  settings: `create table if not exists settings (
    id text primary key default 'global',
    locale text not null default 'en',
    theme text not null default 'warm-dark',
    pomodoroFocus integer not null default 25,
    pomodoroBreak integer not null default 5,
    pomodoroLongBreak integer not null default 15,
    pomodoroLongEvery integer not null default 4,
    notificationsEnabled integer default 0,
    workdayStart integer not null default 8,
    workdayEnd integer not null default 20,
    baseCurrency text not null default 'USD',
    usdToLbpRate real not null default 90000,
    projectCategories text
  )`,
  accounts: `create table if not exists accounts (
    id text primary key,
    name text not null,
    type text not null,
    initialBalance real not null default 0,
    balance real not null default 0,
    currency text not null default 'USD',
    color text default '#d4a574',
    archived integer default 0,
    createdAt real not null
  )`,
  transactions: `create table if not exists transactions (
    id text primary key,
    type text not null,
    amount real not null,
    categoryId text,
    accountId text not null,
    toAccountId text,
    date real not null,
    note text,
    relatedTaskId text,
    relatedGoalId text,
    recurrence text,
    recurrenceParentId text,
    createdAt real not null
  )`,
  categories: `create table if not exists categories (
    id text primary key,
    name text not null,
    type text not null,
    parentCategoryId text,
    color text default '#d4a574',
    icon text,
    createdAt real not null
  )`,
  budgets: `create table if not exists budgets (
    id text primary key,
    categoryId text not null,
    limitAmount real not null,
    period text not null default 'monthly',
    startDate real not null,
    createdAt real not null
  )`,
  savingsGoals: `create table if not exists savingsGoals (
    id text primary key,
    title text not null,
    targetAmount real not null,
    currentAmount real not null default 0,
    currency text default 'USD',
    deadline real,
    linkedGoalId text,
    accountId text,
    color text default '#90b890',
    createdAt real not null
  )`,
  notes: `create table if not exists notes (
    id text primary key,
    title text not null default 'Untitled',
    content text not null default '',
    type text not null default 'text',
    status text not null default 'active',
    category text,
    tagIds text default '[]',
    priority text,
    favorite integer default 0,
    pinned integer default 0,
    color text,
    icon text,
    projectId text,
    language text,
    attachments text default '[]',
    isTemplate integer default 0,
    createdAt real not null,
    updatedAt real not null,
    trashedAt real
  )`,
  concepts: `create table if not exists concepts (
    id text primary key,
    subject text not null default '',
    topic text not null default '',
    title text not null default 'Untitled',
    phase integer not null default 1,
    clarityRating integer not null default 1,
    canExplainWithoutNotes integer default 0,
    notes text,
    resourceLinks text default '[]',
    tags text default '[]',
    problemIds text default '[]',
    createdAt real not null,
    updatedAt real not null
  )`,
  insights: `create table if not exists insights (
    id text primary key,
    subject text not null default '',
    topic text not null default '',
    keyIdea text not null,
    insights text default '[]',
    mistakes text,
    conceptId text,
    problemId text,
    tags text default '[]',
    date text not null,
    nextReviewAt real,
    reviewCount integer default 0,
    createdAt real not null
  )`,
  problems: `create table if not exists problems (
    id text primary key,
    title text not null default 'Untitled',
    subject text not null default '',
    source text,
    difficulty integer default 1,
    patternClass text,
    timeToSolve integer,
    notes text,
    tags text default '[]',
    completed integer default 0,
    completedAt real,
    createdAt real not null
  )`,
  learningSessions: `create table if not exists learningSessions (
    id text primary key,
    subject text not null default '',
    topic text not null default '',
    date text not null,
    duration integer not null default 0,
    completedSteps text default '[]',
    conceptId text,
    insightId text,
    problemId text,
    createdAt real not null
  )`,
  rotationEntries: `create table if not exists rotationEntries (
    id text primary key,
    dayOfWeek integer not null,
    subject text not null,
    topic text not null default '',
    icon text,
    enabled integer default 1
  )`,
  weeklyPlans: `create table if not exists weeklyPlans (
    id text primary key,
    weekStart real not null,
    intention text default '',
    goals text default '[]',
    categories text default '["Work","Freelance","Personal","Studies","University"]',
    categoryNotes text default '{}',
    notes text default '',
    reflection text,
    createdAt real not null,
    updatedAt real not null
  )`,
  weekTemplates: `create table if not exists weekTemplates (
    id text primary key,
    name text not null default 'Untitled Template',
    days text default '[]',
    createdAt real not null
  )`,
  snapshots: `create table if not exists snapshots (
    id text primary key,
    name text not null,
    createdAt real not null,
    data text not null
  )`,
};

function openAt(dbPath) {
  if (db) {
    try { db.close(); } catch {}
    db = null;
  }
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000");

  for (const schema of Object.values(TABLE_SCHEMAS)) {
    db.exec(schema);
  }

  const settingsColumns = db.prepare("pragma table_info(settings)").all();
  if (!settingsColumns.some((column) => column.name === "locale")) {
    db.exec("alter table settings add column locale text not null default 'en'");
  }
  if (!settingsColumns.some((column) => column.name === "theme")) {
    db.exec("alter table settings add column theme text not null default 'warm-dark'");
  }
  if (!settingsColumns.some((column) => column.name === "financeEnabled")) {
    db.exec("alter table settings add column financeEnabled integer not null default 0");
  }
  if (!settingsColumns.some((column) => column.name === "projectCategories")) {
    db.exec("alter table settings add column projectCategories text");
  }

  db.exec(`create table if not exists app_config (
    key text primary key,
    value text not null
  )`);
  db.exec(`create table if not exists users (
    id text primary key,
    name text not null,
    email text not null unique,
    passwordHash text not null,
    passwordSalt text not null,
    role text not null,
    active integer not null default 1,
    createdAt real not null
  )`);
  const userColumns = db.prepare("pragma table_info(users)").all();
  if (!userColumns.some((column) => column.name === "avatar")) {
    db.exec("alter table users add column avatar text");
  }
  db.exec(`create table if not exists auth_sessions (
    tokenHash text primary key,
    userId text not null,
    expiresAt real not null
  )`);
  db.exec(`create table if not exists user_config (
    userId text not null,
    key text not null,
    value text not null,
    primary key (userId, key)
  )`);

  for (const table of TABLES) {
    const columns = db.prepare(`pragma table_info(${table})`).all();
    if (!columns.some((column) => column.name === "userId")) {
      db.exec(`alter table ${table} add column userId text`);
    }
  }

  const taskColumns = db.prepare("pragma table_info(tasks)").all();
  if (!taskColumns.some((column) => column.name === "assigneeId")) {
    db.exec("alter table tasks add column assigneeId text");
  }
  if (!taskColumns.some((column) => column.name === "createdBy")) {
    db.exec("alter table tasks add column createdBy text");
  }
  if (!taskColumns.some((column) => column.name === "assigneeIds")) {
    db.exec("alter table tasks add column assigneeIds text");
  }
  const legacyAssignees = db.prepare(
    `select id, assigneeId from tasks
     where assigneeId is not null and assigneeId != ''
       and (assigneeIds is null or assigneeIds = '' or assigneeIds = '[]')`
  ).all();
  const writeAssignees = db.prepare("update tasks set assigneeIds = ? where id = ?");
  for (const legacy of legacyAssignees) {
    writeAssignees.run(JSON.stringify([legacy.assigneeId]), legacy.id);
  }
  db.prepare(
    "update tasks set createdBy = userId where (createdBy is null or createdBy = '') and userId is not null"
  ).run();
  const taskColumnsAfter = db.prepare("pragma table_info(tasks)").all();
  if (!taskColumnsAfter.some((column) => column.name === "kind")) {
    db.exec("alter table tasks add column kind text not null default 'task'");
  }
  if (!taskColumnsAfter.some((column) => column.name === "sprintId")) {
    db.exec("alter table tasks add column sprintId text");
  }
  if (!taskColumnsAfter.some((column) => column.name === "points")) {
    db.exec("alter table tasks add column points integer");
  }
  if (!db.prepare("select value from app_config where key = ?").get("task_kinds_backfilled")) {
    db.prepare(
      "update tasks set kind = 'subtask' where parentTaskId is not null and parentTaskId != ''"
    ).run();
    db.prepare("update tasks set kind = 'task' where kind is null or kind = ''").run();
    db.prepare("insert into app_config (key, value) values ('task_kinds_backfilled', '1')").run();
  }
  const projectColumns = db.prepare("pragma table_info(projects)").all();
  if (!projectColumns.some((column) => column.name === "managerId")) {
    db.exec("alter table projects add column managerId text");
  }
  if (!projectColumns.some((column) => column.name === "memberIds")) {
    db.exec("alter table projects add column memberIds text");
  }
  const projectFields = [
    ["icon", "text"],
    ["startDate", "real"],
    ["targetDate", "real"],
    ["pinned", "integer default 0"],
    ["milestones", "text"],
  ];
  for (const [name, type] of projectFields) {
    if (!projectColumns.some((column) => column.name === name)) {
      db.exec(`alter table projects add column ${name} ${type}`);
    }
  }
  promoteStoredMilestones();

  const logColumns = db.prepare("pragma table_info(logs)").all();
  if (!logColumns.some((column) => column.name === "relatedTaskIds")) {
    db.exec("alter table logs add column relatedTaskIds text");
  }
  if (!logColumns.some((column) => column.name === "adminNote")) {
    db.exec("alter table logs add column adminNote text");
  }
  if (!logColumns.some((column) => column.name === "adminNoteAt")) {
    db.exec("alter table logs add column adminNoteAt real");
  }
  if (!logColumns.some((column) => column.name === "adminNoteBy")) {
    db.exec("alter table logs add column adminNoteBy text");
  }
  db.exec(`update logs set relatedTaskIds = json_array(relatedTaskId)
    where relatedTaskId is not null and relatedTaskIds is null`);

  db.exec(`create table if not exists activity (
    id text primary key,
    userId text not null,
    actorId text not null,
    area text not null,
    action text not null,
    count integer not null default 1,
    at real not null
  )`);
  db.exec("create index if not exists activity_lookup on activity (userId, actorId, area, action, at)");

  db.exec(`create table if not exists notifications (
    id text primary key,
    userId text not null,
    actorId text not null,
    actorName text not null,
    kind text not null,
    subject text not null default '',
    count integer not null default 1,
    href text not null,
    readAt real,
    createdAt real not null
  )`);
  db.exec("create index if not exists notifications_user on notifications (userId, createdAt)");

  db.exec(`create table if not exists timesheet_policies (
    id text primary key,
    expectedHoursPerDay real not null default 8,
    weekHolidays text not null default '[]',
    updatedAt real not null
  )`);
  db.exec(`create table if not exists timesheet_vacations (
    id text primary key,
    userId text not null,
    date text not null,
    note text not null default '',
    createdAt real not null,
    unique (userId, date)
  )`);
  db.exec(`create table if not exists timesheet_entries (
    id text primary key,
    userId text not null,
    date text not null,
    startHour integer,
    startMinute integer,
    endHour integer,
    endMinute integer,
    breakHours real not null default 0,
    breakSet integer not null default 0,
    notes text not null default '',
    transportation real,
    updatedAt real not null,
    unique (userId, date)
  )`);
  db.exec("create index if not exists timesheet_entries_user_date on timesheet_entries (userId, date)");
  db.exec("create index if not exists timesheet_vacations_user_date on timesheet_vacations (userId, date)");
  const timesheetEntryColumns = db.prepare("pragma table_info(timesheet_entries)").all();
  if (!timesheetEntryColumns.some((column) => column.name === "startMinute")) {
    db.exec("alter table timesheet_entries add column startMinute integer");
  }
  if (!timesheetEntryColumns.some((column) => column.name === "endMinute")) {
    db.exec("alter table timesheet_entries add column endMinute integer");
  }
  if (!timesheetEntryColumns.some((column) => column.name === "breakSet")) {
    db.exec("alter table timesheet_entries add column breakSet integer not null default 0");
  }

  pruneActivity();

  return db;
}

const ACTIVITY_WINDOW = 10 * 60 * 1000;
const ACTIVITY_KEEP = 2000;
const ACTIVITY_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
const NOTICE_WINDOW = 2 * 60 * 1000;

let workspaceListener = () => {};

function onWorkspaceEvent(fn) {
  workspaceListener = fn;
}

function emitWorkspace(event) {
  workspaceListener(event);
}

function clipSubject(value) {
  const text = String(value || "").trim().replace(/\s+/g, " ");
  return text.length > 120 ? `${text.slice(0, 117)}...` : text;
}

function withUser(userId, fn, actorId) {
  return userScope.run({ userId, actorId: actorId || userId, quiet: false }, fn);
}

function currentUserId() {
  const scoped = userScope.getStore();
  if (scoped && scoped.userId) return scoped.userId;
  throw new Error("No workspace");
}

function currentActorId() {
  const scoped = userScope.getStore();
  if (scoped && scoped.userId) return scoped.actorId || scoped.userId;
  throw new Error("No workspace");
}

function recordActivity(userId, actorId, area, action) {
  const scoped = userScope.getStore();
  if (scoped && scoped.quiet) return;
  const now = Date.now();
  const recent = db.prepare(
    `select id from activity
     where userId = ? and actorId = ? and area = ? and action = ? and at >= ?
     order by at desc limit 1`
  ).get(userId, actorId, area, action, now - ACTIVITY_WINDOW);
  if (recent) {
    db.prepare("update activity set at = ?, count = count + 1 where id = ?").run(now, recent.id);
  } else {
    db.prepare(
      "insert into activity (id, userId, actorId, area, action, count, at) values (?, ?, ?, ?, ?, 1, ?)"
    ).run(crypto.randomUUID(), userId, actorId, area, action, now);
  }
  pruneActivity();
}

function pruneActivity() {
  db.prepare("delete from activity where at < ?").run(Date.now() - ACTIVITY_MAX_AGE);
  const extra = db.prepare("select count(*) as n from activity").get().n - ACTIVITY_KEEP;
  if (extra > 0) {
    db.prepare(
      "delete from activity where id in (select id from activity order by at asc limit ?)"
    ).run(extra);
  }
}

function dayStart(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day || ""))) throw new Error("Pick a valid date");
  const [year, month, date] = String(day).split("-").map(Number);
  const start = new Date(year, month - 1, date);
  if (start.getFullYear() !== year || start.getMonth() !== month - 1 || start.getDate() !== date) {
    throw new Error("Pick a valid date");
  }
  return start.getTime();
}

function deleteActivityRange(fromDay, toDay) {
  const start = dayStart(fromDay);
  const end = dayStart(toDay);
  if (end < start) throw new Error("The end date is before the start date");
  // shortcut: fixed 24h after local midnight, upgrade if a DST day must match the calendar exactly
  const result = db.prepare("delete from activity where at >= ? and at < ?").run(start, end + 24 * 60 * 60 * 1000);
  return { deleted: result.changes };
}

function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    active: !!row.active,
    createdAt: row.createdAt,
    avatar: row.avatar || null,
  };
}

function needsSetup() {
  return db.prepare("select count(*) as n from users").get().n === 0;
}

function initDatabase() {
  return openAt(getDbPath());
}

function ownedId(store, id) {
  return store === "settings" ? currentUserId() : id;
}

function viewingOtherFinance() {
  return currentActorId() !== currentUserId();
}

function denyOtherFinance(store) {
  if (!viewingOtherFinance() || !FINANCE_STORES.includes(store)) return;
  const error = new Error("Not found");
  error.status = 404;
  throw error;
}

function withoutFinance(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const copy = { ...value };
  for (const store of FINANCE_STORES) delete copy[store];
  return copy;
}

function redactSnapshot(row) {
  if (!viewingOtherFinance() || !row) return row;
  if (typeof row.data === "string") {
    try {
      return { ...row, data: JSON.stringify(withoutFinance(JSON.parse(row.data))) };
    } catch {
      return row;
    }
  }
  if (row.data && typeof row.data === "object") return { ...row, data: withoutFinance(row.data) };
  return row;
}

function userRole(userId) {
  const row = db.prepare("select role from users where id = ?").get(userId);
  return row ? row.role : "member";
}

function actorIsAdmin() {
  return userRole(currentActorId()) === "admin";
}

function managerView() {
  return userRole(currentUserId()) === "admin" && currentActorId() === currentUserId();
}

function assignedMembers(row) {
  if (!row) return [];
  let ids = row.memberIds;
  if (typeof ids === "string") {
    try { ids = JSON.parse(ids); } catch { ids = []; }
  }
  if (!Array.isArray(ids)) ids = [];
  ids = ids.filter((id) => typeof id === "string" && id);
  if (ids.length) return ids;
  return row.managerId ? [row.managerId] : [];
}

function cleanMemberIds(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((id) => typeof id === "string" && id))];
}

function cleanMilestones(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const item of value.slice(0, 50)) {
    if (!item || typeof item !== "object") continue;
    const title = String(item.title || "").trim().slice(0, 200);
    if (!title) continue;
    const date = Number(item.date);
    const milestone = {
      id: typeof item.id === "string" && item.id ? item.id.slice(0, 80) : crypto.randomUUID(),
      title,
      done: !!item.done,
    };
    if (Number.isFinite(date)) milestone.date = date;
    out.push(milestone);
  }
  return out;
}

function optionalProjectTime(value, provided, fallback) {
  if (!provided) return fallback ?? null;
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function taskAssignees(row) {
  if (!row) return [];
  let ids = row.assigneeIds;
  if (typeof ids === "string") {
    try { ids = JSON.parse(ids); } catch { ids = []; }
  }
  if (!Array.isArray(ids)) ids = [];
  ids = [...new Set(ids.filter((id) => typeof id === "string" && id))];
  if (ids.length) return ids;
  return row.assigneeId ? [row.assigneeId] : [];
}

function cleanAssigneeIds(value) {
  if (!Array.isArray(value)) return [];
  const unique = [...new Set(value.filter((id) => typeof id === "string" && id))];
  if (!unique.length) return [];
  const known = new Set(
    db.prepare(`select id from users where id in (${unique.map(() => "?").join(",")})`).all(...unique).map((row) => row.id)
  );
  return unique.filter((id) => known.has(id));
}

function taskDirectlyVisible(row) {
  if (!row) return false;
  const userId = currentUserId();
  if (managerView()) {
    if (row.userId === userId) return true;
    return memberAccountIds().includes(row.userId);
  }
  if (row.createdBy === userId) return true;
  return taskAssignees(row).includes(userId);
}

function taskVisible(row) {
  if (taskDirectlyVisible(row)) return true;
  if (!row || !row.parentTaskId) return false;
  const parent = db.prepare("select * from tasks where id = ?").get(row.parentTaskId);
  if (!parent || !taskDirectlyVisible(parent)) return false;
  if (row.userId !== parent.userId && row.projectId !== parent.projectId) return false;
  return true;
}

function memberAccountIds() {
  return db.prepare("select id from users where role = 'member'").all().map((row) => row.id);
}

function rowsByUserIds(store, ids) {
  if (!ids.length) return [];
  return db.prepare(`select * from ${store} where userId in (${ids.map(() => "?").join(",")})`).all(...ids);
}

function dedupeRows(rows) {
  const seen = new Set();
  const out = [];
  for (const row of rows) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    out.push(parseRow(row));
  }
  return out;
}

function visibleProjectRows() {
  const userId = currentUserId();
  const owned = db.prepare("select * from projects where userId = ?").all(userId);
  const extra = managerView()
    ? rowsByUserIds("projects", memberAccountIds())
    : db.prepare("select * from projects where userId != ?").all(userId)
      .filter((row) => assignedMembers(row).includes(userId));
  return dedupeRows(owned.concat(extra));
}

function visibleTaskRows() {
  const userId = currentUserId();
  const rows = managerView()
    ? db.prepare("select * from tasks where userId = ?").all(userId).concat(rowsByUserIds("tasks", memberAccountIds()))
    : db.prepare("select * from tasks").all().filter((row) => taskDirectlyVisible(row));
  const seen = new Set(rows.map((row) => row.id));
  const parents = new Map(rows.map((row) => [row.id, row]));
  const parentIds = [...seen];
  if (parentIds.length) {
    const children = db.prepare(
      `select * from tasks where parentTaskId in (${parentIds.map(() => "?").join(",")})`
    ).all(...parentIds);
    for (const child of children) {
      const parent = parents.get(child.parentTaskId);
      if (!parent || seen.has(child.id)) continue;
      if (child.userId !== parent.userId && child.projectId !== parent.projectId) continue;
      seen.add(child.id);
      rows.push(child);
    }
  }
  return dedupeRows(rows);
}

function visibleWorkLogRows() {
  const ids = visibleTaskRows().map((row) => row.id);
  if (!ids.length) return [];
  const rows = db.prepare(
    `select * from workLogs where taskId in (${ids.map(() => "?").join(",")})`
  ).all(...ids);
  return dedupeRows(rows);
}

function canWriteTask(row) {
  if (!row) return false;
  if (actorIsAdmin()) return true;
  return taskVisible(row);
}

function shareTask(ids, task) {
  if (!task) return;
  if (task.userId) ids.add(task.userId);
  if (task.createdBy) ids.add(task.createdBy);
  for (const id of taskAssignees(task)) ids.add(id);
}

function notifyShare(store, row, previous) {
  const scoped = userScope.getStore();
  if (scoped && scoped.quiet) return;
  if (store === "sprints" || store === "milestones") {
    const ids = db.prepare("select id from users where active = 1").all().map((user) => user.id);
    emitWorkspace({ type: "changed", userIds: ids });
    return;
  }
  if (store !== "tasks" && store !== "projects" && store !== "workLogs") return;
  const ids = new Set();
  if (row.userId) ids.add(row.userId);
  for (const admin of db.prepare("select id from users where role = 'admin' and active = 1").all()) {
    ids.add(admin.id);
  }
  if (store === "projects") {
    for (const id of assignedMembers(row)) ids.add(id);
  }
  if (store === "tasks") {
    shareTask(ids, row);
    if (previous) shareTask(ids, previous);
  }
  if (store === "workLogs") {
    if (row.authorId) ids.add(row.authorId);
    shareTask(ids, db.prepare("select * from tasks where id = ?").get(row.taskId));
  }
  emitWorkspace({ type: "changed", userIds: [...ids] });
}

function getAll(store, ownedOnly = false) {
  assertStore(store);
  if (viewingOtherFinance() && FINANCE_STORES.includes(store)) return [];
  if (!ownedOnly && store === "projects") return visibleProjectRows();
  if (!ownedOnly && store === "tasks") return visibleTaskRows();
  if (!ownedOnly && store === "workLogs") return visibleWorkLogRows();
  if (!ownedOnly && store === "sprints") return allSprintRows();
  if (!ownedOnly && store === "milestones") return visibleMilestoneRows();
  const rows = db.prepare(`select * from ${store} where userId = ?`).all(currentUserId()).map(parseRow);
  return store === "snapshots" ? rows.map(redactSnapshot) : rows;
}

function getOne(store, id) {
  assertStore(store);
  denyOtherFinance(store);
  if (store === "projects") return visibleProjectRows().find((row) => row.id === id);
  if (store === "tasks") return visibleTaskRows().find((row) => row.id === id);
  if (store === "workLogs") return visibleWorkLogRows().find((row) => row.id === id);
  if (store === "sprints") {
    const sprint = db.prepare("select * from sprints where id = ?").get(id);
    return sprint ? parseRow(sprint) : undefined;
  }
  if (store === "milestones") return visibleMilestoneRows().find((row) => row.id === id);
  const row = db.prepare(`select * from ${store} where id = ? and userId = ?`).get(ownedId(store, id), currentUserId());
  return row ? redactSnapshot(parseRow(row)) : undefined;
}

function workLogMinutes(value) {
  if (value === "" || value == null) return null;
  if (typeof value !== "number" && typeof value !== "string") throw new Error("Minutes must be zero or more");
  const minutes = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(minutes) || !Number.isInteger(minutes) || minutes < 0) {
    throw new Error("Minutes must be zero or more");
  }
  return minutes;
}

function cleanWorkLog(value, existing) {
  const taskId = typeof value.taskId === "string" ? value.taskId : "";
  const task = taskId ? db.prepare("select * from tasks where id = ?").get(taskId) : undefined;
  if (!task || !canWriteTask(task)) throw new Error("Not found");
  if (existing) {
    const previous = existing.taskId
      ? db.prepare("select * from tasks where id = ?").get(existing.taskId)
      : undefined;
    if (!previous || !canWriteTask(previous)) throw new Error("Not found");
  }
  const content = String(value.content ?? "").trim();
  if (!content) throw new Error("Write what you did");
  dayStart(value.date);
  return {
    taskId: task.id,
    userId: task.userId,
    date: String(value.date),
    content,
    minutes: workLogMinutes(value.minutes),
    authorId: existing ? (existing.authorId || null) : currentActorId(),
    createdAt: existing
      ? existing.createdAt
      : (Number.isFinite(Number(value.createdAt)) ? Number(value.createdAt) : Date.now()),
    updatedAt: Date.now(),
  };
}

function cleanProjectCategories(value) {
  if (!Array.isArray(value)) return null;
  const seen = new Set();
  const categories = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const name = typeof item.name === "string" ? item.name.trim().slice(0, 80) : "";
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const icon = typeof item.icon === "string" && item.icon.trim() ? item.icon.trim().slice(0, 40) : "Tag";
    const color = typeof item.color === "string" && item.color.trim() ? item.color.trim().slice(0, 20) : "#c8a890";
    categories.push({ name, icon, color, ...(item.managed === true ? { managed: true } : {}) });
    if (categories.length >= 100) break;
  }
  return categories;
}

const DEFAULT_MANAGED_CATEGORY = { name: "Work", icon: "Briefcase", color: "#d4a574" };
const MANAGED_CATEGORY_KEY = "managedProjectCategory";
const LEGACY_PERSONAL_CATEGORIES = ["freelance", "personal", "studies", "university"];

function categoryKey(name) {
  return String(name || "").trim().toLowerCase();
}

function readAppConfig(key) {
  const row = db.prepare("select value from app_config where key = ?").get(key);
  return row ? row.value : null;
}

function writeAppConfig(key, value) {
  db.prepare(
    "insert into app_config (key, value) values (?, ?) on conflict(key) do update set value = excluded.value"
  ).run(key, value);
}

function officialCategory() {
  const raw = readAppConfig(MANAGED_CATEGORY_KEY);
  let parsed = null;
  if (raw) {
    try { parsed = JSON.parse(raw); } catch { parsed = null; }
  }
  const name = parsed && typeof parsed.name === "string" ? parsed.name.trim().slice(0, 80) : "";
  return {
    name: name || DEFAULT_MANAGED_CATEGORY.name,
    icon: parsed && typeof parsed.icon === "string" && parsed.icon.trim()
      ? parsed.icon.trim().slice(0, 40)
      : DEFAULT_MANAGED_CATEGORY.icon,
    color: parsed && typeof parsed.color === "string" && parsed.color.trim()
      ? parsed.color.trim().slice(0, 20)
      : DEFAULT_MANAGED_CATEGORY.color,
    managed: true,
  };
}

function parseStoredCategories(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string" || !value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function untouchedLegacyList(categories, userId) {
  if (!Array.isArray(categories) || categories.length !== 5) return false;
  const names = new Set(categories.map((item) => categoryKey(item && item.name)));
  if (names.size !== 5 || !names.has("work")) return false;
  if (!LEGACY_PERSONAL_CATEGORIES.every((name) => names.has(name))) return false;
  const used = db.prepare("select category from projects where userId = ?").all(userId);
  return !used.some((row) => LEGACY_PERSONAL_CATEGORIES.includes(categoryKey(row.category)));
}

function managedNameTaken(name, previousName) {
  const target = categoryKey(name);
  const previous = categoryKey(previousName);
  if (!target || target === previous) return false;
  const rows = db.prepare("select projectCategories from settings").all();
  for (const row of rows) {
    const list = parseStoredCategories(row.projectCategories);
    if (list.some((item) => item && !item.managed && categoryKey(item.name) === target)) return true;
  }
  const project = db.prepare(
    "select id from projects where category is not null and lower(category) = ? and lower(category) != ? limit 1"
  ).get(target, previous);
  return !!project;
}

function personalCategories(list, officialName) {
  const personal = [];
  const seen = new Set([categoryKey(officialName)]);
  for (const item of list) {
    if (!item || item.managed) continue;
    const name = typeof item.name === "string" ? item.name.trim().slice(0, 80) : "";
    const key = categoryKey(name);
    if (!name || seen.has(key)) continue;
    seen.add(key);
    personal.push({
      name,
      icon: typeof item.icon === "string" && item.icon.trim() ? item.icon.trim().slice(0, 40) : "Tag",
      color: typeof item.color === "string" && item.color.trim() ? item.color.trim().slice(0, 20) : "#c8a890",
    });
  }
  return personal;
}

function applyOfficialToAll(category, previousName) {
  const rows = db.prepare("select id, projectCategories from settings").all();
  const next = { name: category.name, icon: category.icon, color: category.color, managed: true };
  const previous = categoryKey(previousName);
  for (const row of rows) {
    const personal = personalCategories(parseStoredCategories(row.projectCategories), next.name)
      .filter((item) => categoryKey(item.name) !== previous);
    db.prepare("update settings set projectCategories = ? where id = ?").run(JSON.stringify([next, ...personal]), row.id);
  }
}

function mergeProjectCategories(value, userId, allowRename) {
  const official = officialCategory();
  let cleaned = cleanProjectCategories(value) || [];
  if (untouchedLegacyList(cleaned, userId)) {
    cleaned = cleaned.filter((item) => item.managed === true);
  }
  const incomingManaged = cleaned.find((item) => item.managed);
  let next = { ...official };
  if (allowRename && incomingManaged && categoryKey(incomingManaged.name) !== categoryKey(official.name)) {
    if (managedNameTaken(incomingManaged.name, official.name)) throw new Error("That category already exists");
    next = {
      name: incomingManaged.name,
      icon: incomingManaged.icon || official.icon,
      color: incomingManaged.color || official.color,
      managed: true,
    };
    writeAppConfig(MANAGED_CATEGORY_KEY, JSON.stringify({ name: next.name, icon: next.icon, color: next.color }));
    db.prepare("update projects set category = ? where lower(category) = ?").run(next.name, categoryKey(official.name));
    applyOfficialToAll(next, official.name);
  }
  return [{ name: next.name, icon: next.icon, color: next.color, managed: true }, ...personalCategories(cleaned, next.name)];
}

const WORK_KINDS = new Set(["story", "task", "subtask", "bug"]);

function fail(message, status) {
  const error = new Error(message);
  error.status = status || 400;
  return error;
}

function parseJsonList(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === "string" && value) {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function cleanPoints(value) {
  if (value == null || value === "") return null;
  const n = Math.round(Number(value));
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(n, 999);
}

function normalizeKind(value, existingKind) {
  if (WORK_KINDS.has(value)) return value;
  if (WORK_KINDS.has(existingKind)) return existingKind;
  return "task";
}

function recurrenceOf(row) {
  if (!row) return null;
  let rec = row.recurrence;
  if (typeof rec === "string") {
    try { rec = JSON.parse(rec); } catch { rec = null; }
  }
  return rec && typeof rec === "object" ? rec : null;
}

function isRecurringTemplate(row) {
  const rec = recurrenceOf(row);
  return !!(rec && rec.freq && rec.freq !== "none" && !row.recurrenceParentId);
}

function promoteMilestoneList(projectId, userId, items, createdAt) {
  if (!projectId || !Array.isArray(items)) return;
  const exists = db.prepare("select id from milestones where id = ?");
  const insert = db.prepare(
    `insert into milestones
      (id, projectId, title, date, done, doneAt, sprintId, points, createdAt, updatedAt, userId)
     values (?, ?, ?, ?, ?, null, null, null, ?, ?, ?)`
  );
  const now = Date.now();
  for (const item of items.slice(0, 50)) {
    if (!item || typeof item !== "object") continue;
    const title = String(item.title || "").trim().slice(0, 200);
    if (!title) continue;
    const id = typeof item.id === "string" && item.id ? item.id.slice(0, 80) : crypto.randomUUID();
    if (exists.get(id)) continue;
    const date = Number(item.date);
    insert.run(
      id,
      projectId,
      title,
      Number.isFinite(date) ? date : null,
      item.done ? 1 : 0,
      createdAt || now,
      now,
      userId || null,
    );
  }
}

function promoteStoredMilestones() {
  if (db.prepare("select value from app_config where key = ?").get("milestones_promoted")) return;
  const projects = db.prepare("select id, userId, milestones, createdAt from projects").all();
  for (const project of projects) {
    promoteMilestoneList(project.id, project.userId, parseJsonList(project.milestones), project.createdAt);
  }
  db.prepare("insert into app_config (key, value) values ('milestones_promoted', '1')").run();
}

function allSprintRows() {
  return dedupeRows(db.prepare("select * from sprints order by startDate asc").all());
}

function visibleMilestoneRows() {
  const projectIds = new Set(visibleProjectRows().map((row) => row.id));
  if (!projectIds.size) return [];
  return dedupeRows(
    db.prepare("select * from milestones").all().filter((row) => projectIds.has(row.projectId))
  );
}

function appendScope(sprintId, entry) {
  if (!sprintId) return;
  const sprint = db.prepare("select id, status, scopeLog from sprints where id = ?").get(sprintId);
  if (!sprint || sprint.status !== "active") return;
  const log = parseJsonList(sprint.scopeLog);
  log.push(entry);
  db.prepare("update sprints set scopeLog = ?, updatedAt = ? where id = ?")
    .run(JSON.stringify(log), entry.at, sprintId);
}

function trackScope(itemType, existing, row) {
  const before = existing?.sprintId || null;
  const after = row.sprintId || null;
  const beforePoints = cleanPoints(existing?.points);
  const afterPoints = cleanPoints(row.points);
  const beforeDone = itemType === "task" ? existing?.status === "done" : !!(existing && existing.done);
  const afterDone = itemType === "task" ? row.status === "done" : !!row.done;
  const now = Date.now();
  const base = { at: now, itemType, itemId: row.id };
  if (before && before !== after) {
    appendScope(before, { ...base, action: "remove", points: beforePoints });
  }
  if (after && before !== after) {
    appendScope(after, { ...base, action: "add", points: afterPoints });
    if (afterDone) appendScope(after, { ...base, action: "complete", points: afterPoints });
  } else if (after) {
    if (beforePoints !== afterPoints) {
      appendScope(after, { ...base, action: "repoint", points: afterPoints });
    }
    if (beforeDone !== afterDone) {
      appendScope(after, { ...base, action: afterDone ? "complete" : "reopen", points: afterPoints });
    }
  }
}

function closedSprintId(sprintId) {
  if (!sprintId) return false;
  const sprint = db.prepare("select status from sprints where id = ?").get(sprintId);
  return !!(sprint && sprint.status === "closed");
}

function assignSprint(nextId, previousId) {
  const next = nextId || null;
  const previous = previousId || null;
  if (closedSprintId(previous) || closedSprintId(next)) {
    if (next !== previous) throw fail("Sprint is closed", 400);
    return previous;
  }
  if (!next) return null;
  const sprint = db.prepare("select id, status from sprints where id = ?").get(next);
  if (!sprint) throw fail("Unknown sprint", 400);
  return sprint.id;
}

function assertKindShape(row) {
  const kind = row.kind;
  const parentId = row.parentTaskId || null;
  if (kind === "story" && parentId) throw fail("A story cannot have a parent", 400);
  if (kind === "subtask" && !parentId) throw fail("A subtask needs a parent", 400);
  if (parentId) {
    if (parentId === row.id) throw fail("Not found", 404);
    const parent = db.prepare("select * from tasks where id = ?").get(parentId);
    if (!parent || !taskVisible(parent)) throw fail("Not found", 404);
    const parentKind = normalizeKind(parent.kind);
    if ((kind === "task" || kind === "bug") && parentKind !== "story") {
      throw fail("A task or bug can only sit under a story", 400);
    }
    if (kind === "subtask" && !["story", "task", "bug"].includes(parentKind)) {
      throw fail("A subtask cannot sit under another subtask", 400);
    }
  }
  const children = db.prepare("select kind from tasks where parentTaskId = ?").all(row.id);
  if (kind === "subtask" && children.length) throw fail("A subtask cannot contain other items", 400);
  if (kind !== "story" && children.some((child) => child.kind === "task" || child.kind === "bug")) {
    throw fail("Only a story can contain a task or a bug", 400);
  }
}

function canEditProject(project) {
  if (!project) return false;
  if (actorIsAdmin()) return true;
  const actor = currentActorId();
  return project.userId === actor || assignedMembers(project).includes(actor);
}

function putOne(store, value) {
  assertStore(store);
  denyOtherFinance(store);
  if (!value || typeof value.id !== "string" || !value.id) throw new Error("Row id is required");
  const userId = currentUserId();
  const row = { ...value, userId };
  if (store === "settings") {
    row.id = userId;
    if (viewingOtherFinance()) {
      const current = db.prepare("select financeEnabled from settings where id = ?").get(userId);
      if (current) row.financeEnabled = current.financeEnabled;
    }
    if (Array.isArray(value.projectCategories)) {
      const allowRename = actorIsAdmin() && currentActorId() === currentUserId();
      row.projectCategories = mergeProjectCategories(value.projectCategories, userId, allowRename);
    } else {
      delete row.projectCategories;
    }
  }
  if (store === "logs") {
    delete row.adminNote;
    delete row.adminNoteAt;
    delete row.adminNoteBy;
  }
  const existing = (store === "tasks" || store === "logs" || store === "projects" || store === "workLogs" || store === "sprints" || store === "milestones")
    ? db.prepare(`select * from ${store} where id = ?`).get(row.id)
    : db.prepare(`select userId from ${store} where id = ?`).get(row.id);
  if (store === "projects") {
    if (existing && existing.userId !== userId) {
      if (!(actorIsAdmin() && currentActorId() === currentUserId())) throw new Error("Not found");
      row.userId = existing.userId;
    }
    if (actorIsAdmin()) {
      row.managerId = currentActorId();
      row.memberIds = Array.isArray(value.memberIds) ? cleanMemberIds(value.memberIds) : assignedMembers(existing);
    } else if (existing) {
      row.memberIds = assignedMembers(existing);
      row.managerId = existing.managerId || null;
    } else {
      row.memberIds = [];
      row.managerId = null;
    }
    const has = (key) => Object.prototype.hasOwnProperty.call(value, key);
    row.icon = has("icon")
      ? (typeof value.icon === "string" && value.icon.trim() ? value.icon.trim().slice(0, 40) : null)
      : (existing?.icon ?? null);
    row.startDate = optionalProjectTime(value.startDate, has("startDate"), existing?.startDate);
    row.targetDate = optionalProjectTime(value.targetDate, has("targetDate"), existing?.targetDate);
    row.pinned = has("pinned") ? (value.pinned ? 1 : 0) : (existing?.pinned ? 1 : 0);
    if (has("milestones")) promoteMilestoneList(row.id, row.userId, value.milestones, existing?.createdAt);
    row.milestones = existing?.milestones ?? null;
  }
  if (store === "sprints") {
    if (!managerView()) throw fail("Forbidden", 403);
    row.userId = existing?.userId || userId;
    row.name = String(value.name || existing?.name || "Sprint").trim().slice(0, 120) || "Sprint";
    row.goal = typeof value.goal === "string" && value.goal.trim() ? value.goal.trim().slice(0, 500) : null;
    const start = Number(value.startDate);
    const end = Number(value.endDate);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) throw fail("Pick a valid date range", 400);
    row.createdAt = existing?.createdAt || Date.now();
    row.updatedAt = Date.now();
    if (!existing) {
      row.startDate = start;
      row.endDate = end;
      const quiet = !!(userScope.getStore() && userScope.getStore().quiet);
      const imported = quiet && ["planned", "active", "closed"].includes(value.status);
      row.status = imported ? value.status : "planned";
      row.startedAt = imported ? (value.startedAt ?? null) : null;
      row.closedAt = imported ? (value.closedAt ?? null) : null;
      row.commitment = imported ? (value.commitment ?? null) : null;
      row.scopeLog = imported ? (value.scopeLog ?? null) : null;
    } else if (existing.status === "closed") {
      row.startDate = existing.startDate;
      row.endDate = existing.endDate;
      row.status = "closed";
      row.startedAt = existing.startedAt ?? null;
      row.closedAt = existing.closedAt ?? null;
      row.commitment = existing.commitment ?? null;
      row.scopeLog = existing.scopeLog ?? null;
    } else {
      row.startDate = start;
      row.endDate = end;
      row.status = existing.status || "planned";
      row.startedAt = existing.startedAt ?? null;
      row.closedAt = existing.closedAt ?? null;
      row.commitment = existing.commitment ?? null;
      row.scopeLog = existing.scopeLog ?? null;
    }
  }
  if (store === "milestones") {
    const project = value.projectId ? db.prepare("select * from projects where id = ?").get(value.projectId) : null;
    if (!project || !canEditProject(project)) throw fail("Not found", 404);
    row.userId = existing?.userId || project.userId;
    row.projectId = project.id;
    row.title = String(value.title || "").trim().slice(0, 200);
    if (!row.title) throw fail("Title is required", 400);
    const has = (key) => Object.prototype.hasOwnProperty.call(value, key);
    row.date = has("date") ? optionalProjectTime(value.date, true, null) : (existing?.date ?? null);
    const done = has("done") ? !!value.done : !!(existing && existing.done);
    row.done = done ? 1 : 0;
    row.doneAt = done ? (existing?.done ? (existing.doneAt || Date.now()) : Date.now()) : null;
    row.createdAt = existing?.createdAt || Date.now();
    row.updatedAt = Date.now();
    const previousSprint = existing?.sprintId || null;
    if (closedSprintId(previousSprint)) {
      if (managerView()) {
        const requestedSprint = has("sprintId") ? (value.sprintId || null) : previousSprint;
        const requestedPoints = has("points") ? cleanPoints(value.points) : cleanPoints(existing?.points);
        if ((requestedSprint || null) !== previousSprint || requestedPoints !== cleanPoints(existing?.points)) {
          throw fail("Sprint is closed", 400);
        }
      }
      row.sprintId = previousSprint;
      row.points = existing?.points ?? null;
    } else if (managerView()) {
      row.sprintId = assignSprint(has("sprintId") ? value.sprintId : previousSprint, previousSprint);
      row.points = has("points") ? cleanPoints(value.points) : cleanPoints(existing?.points);
    } else {
      row.sprintId = previousSprint;
      row.points = existing?.points ?? null;
    }
  }
  if (store === "tasks") {
    if (!existing) row.createdBy = currentActorId();
    else row.createdBy = existing.createdBy || null;
    const actor = currentActorId();
    const canAssign = actorIsAdmin() || !existing || existing.createdBy === actor;
    if (canAssign && Array.isArray(value.assigneeIds)) {
      row.assigneeIds = cleanAssigneeIds(value.assigneeIds);
    } else if (existing) {
      row.assigneeIds = taskAssignees(existing);
    } else {
      row.assigneeIds = [];
    }
    row.assigneeId = null;
    if (row.projectId) {
      const project = db.prepare("select * from projects where id = ?").get(row.projectId);
      if (!project) throw new Error("Unknown project");
      const sameProject = !!(existing && existing.projectId === row.projectId);
      const allowedByProject = actorIsAdmin() || project.userId === actor || assignedMembers(project).includes(actor);
      if (!allowedByProject && !(sameProject && canWriteTask(existing))) {
        const error = new Error("Forbidden");
        error.status = 403;
        throw error;
      }
      row.userId = project.userId;
    } else if (existing && existing.userId !== userId) {
      if (!(actorIsAdmin() && currentActorId() === currentUserId())) throw new Error("Not found");
      row.userId = existing.userId;
    }
    if (existing && !canWriteTask(existing)) throw new Error("Not found");
    row.kind = normalizeKind(value.kind, existing?.kind);
    if (row.kind === "story") row.parentTaskId = null;
    assertKindShape(row);
    const previousSprint = existing?.sprintId || null;
    const has = (key) => Object.prototype.hasOwnProperty.call(value, key);
    if (closedSprintId(previousSprint)) {
      if (managerView()) {
        const requestedSprint = has("sprintId") ? (value.sprintId || null) : previousSprint;
        const requestedPoints = has("points") ? cleanPoints(value.points) : cleanPoints(existing?.points);
        if ((requestedSprint || null) !== previousSprint || (row.kind !== "subtask" && requestedPoints !== cleanPoints(existing?.points))) {
          throw fail("Sprint is closed", 400);
        }
      }
      row.sprintId = previousSprint;
      row.points = row.kind === "subtask" ? null : (existing?.points ?? null);
    } else if (managerView()) {
      row.sprintId = assignSprint(has("sprintId") ? value.sprintId : previousSprint, previousSprint);
      row.points = row.kind === "subtask"
        ? null
        : (has("points") ? cleanPoints(value.points) : cleanPoints(existing?.points));
    } else {
      row.sprintId = previousSprint;
      row.points = row.kind === "subtask" ? null : (existing?.points ?? null);
    }
    if (isRecurringTemplate(row) && row.sprintId) throw fail("A repeating template stays out of a sprint", 400);
  }
  if (store === "workLogs") {
    const cleaned = cleanWorkLog(value, existing);
    for (const key of Object.keys(row)) delete row[key];
    Object.assign(row, { id: value.id, ...cleaned });
  }
  // shortcut: an import keeps its ids, so a row already owned by someone else is rejected
  if (store !== "tasks" && store !== "projects" && store !== "workLogs" && store !== "milestones" && store !== "sprints" && existing && existing.userId !== userId) {
    throw new Error("Not found");
  }
  const keys = Object.keys(row);
  for (const key of keys) assertIdent(key);
  const write = db.transaction(() => {
    if (existing) {
      const setKeys = keys.filter((k) => k !== "id");
      const setClause = setKeys.map((k) => `${k} = ?`).join(", ");
      const vals = setKeys.map((k) => serializeValue(row[k]));
      db.prepare(`update ${store} set ${setClause} where id = ? and userId = ?`).run(...vals, row.id, existing.userId);
    } else {
      const placeholders = keys.map(() => "?").join(", ");
      const vals = keys.map((k) => serializeValue(row[k]));
      db.prepare(`insert into ${store} (${keys.join(", ")}) values (${placeholders})`).run(...vals);
    }
    if (store === "tasks") trackScope("task", existing, row);
    if (store === "milestones") trackScope("milestone", existing, row);
  });
  write();
  recordActivity(row.userId, currentActorId(), store, existing ? "updated" : "created");
  maybeNotify(store, existing, row);
  notifyShare(store, row, existing);
  return row;
}

function startSprint(id) {
  if (!managerView()) throw fail("Forbidden", 403);
  const sprint = db.prepare("select * from sprints where id = ?").get(id);
  if (!sprint) throw fail("Not found", 404);
  if (sprint.status !== "planned") throw fail("Sprint cannot be started", 400);
  if (db.prepare("select id from sprints where status = 'active'").get()) {
    throw fail("Another sprint is already active", 400);
  }
  const now = Date.now();
  const tasks = db.prepare("select id, points, status from tasks where sprintId = ?").all(id);
  const milestones = db.prepare("select id, points, done from milestones where sprintId = ?").all(id);
  const commitment = [
    ...tasks.map((task) => ({ itemType: "task", itemId: task.id, points: cleanPoints(task.points) })),
    ...milestones.map((item) => ({ itemType: "milestone", itemId: item.id, points: cleanPoints(item.points) })),
  ];
  const scopeLog = [];
  for (const task of tasks) {
    if (task.status === "done") {
      scopeLog.push({ at: now, action: "complete", itemType: "task", itemId: task.id, points: cleanPoints(task.points) });
    }
  }
  for (const item of milestones) {
    if (item.done) {
      scopeLog.push({ at: now, action: "complete", itemType: "milestone", itemId: item.id, points: cleanPoints(item.points) });
    }
  }
  db.prepare(
    "update sprints set status = 'active', startedAt = ?, commitment = ?, scopeLog = ?, updatedAt = ? where id = ?"
  ).run(now, JSON.stringify(commitment), JSON.stringify(scopeLog), now, id);
  recordActivity(sprint.userId || currentUserId(), currentActorId(), "sprints", "updated");
  notifyShare("sprints", sprint);
  return getOne("sprints", id);
}

function closeSprint(id, moveTo) {
  if (!managerView()) throw fail("Forbidden", 403);
  const sprint = db.prepare("select * from sprints where id = ?").get(id);
  if (!sprint) throw fail("Not found", 404);
  if (sprint.status !== "active") throw fail("Sprint is not active", 400);
  const destination = moveTo || null;
  if (destination) {
    const next = db.prepare("select id, status from sprints where id = ?").get(destination);
    if (!next || next.id === id || next.status !== "planned") throw fail("Choose a planned sprint", 400);
  }
  const now = Date.now();
  const run = db.transaction(() => {
    db.prepare(
      "update tasks set sprintId = ?, updatedAt = ? where sprintId = ? and status != 'done'"
    ).run(destination, now, id);
    db.prepare(
      "update milestones set sprintId = ?, updatedAt = ? where sprintId = ? and (done is null or done = 0)"
    ).run(destination, now, id);
    db.prepare("update sprints set status = 'closed', closedAt = ?, updatedAt = ? where id = ?").run(now, now, id);
  });
  run();
  recordActivity(sprint.userId || currentUserId(), currentActorId(), "sprints", "updated");
  notifyShare("sprints", sprint);
  return getOne("sprints", id);
}

function writeNotice(recipientId, actor, kind, subject, href, coalesce) {
  const now = Date.now();
  if (coalesce) {
    const recent = db.prepare(
      `select id, count from notifications
       where userId = ? and actorId = ? and kind = ? and readAt is null and createdAt >= ?
       order by createdAt desc limit 1`
    ).get(recipientId, actor.id, kind, now - NOTICE_WINDOW);
    if (recent) {
      db.prepare(
        "update notifications set subject = ?, count = ?, href = ?, createdAt = ? where id = ?"
      ).run(subject, recent.count + 1, href, now, recent.id);
      return;
    }
  }
  db.prepare(
    `insert into notifications
      (id, userId, actorId, actorName, kind, subject, count, href, readAt, createdAt)
     values (?, ?, ?, ?, ?, ?, 1, ?, null, ?)`
  ).run(crypto.randomUUID(), recipientId, actor.id, actor.name, kind, subject, href, now);
}

function notifyAdmins(kind, subject, href, coalesce) {
  const scoped = userScope.getStore();
  if (scoped && scoped.quiet) return;
  const actor = db.prepare("select id, name, role from users where id = ?").get(currentActorId());
  if (!actor || actor.role === "admin") return;
  const admins = db.prepare(
    "select id from users where role = 'admin' and active = 1 and id != ?"
  ).all(actor.id);
  if (!admins.length) return;
  for (const admin of admins) writeNotice(admin.id, actor, kind, subject, href, coalesce);
  emitWorkspace({ type: "notification", userIds: admins.map((admin) => admin.id) });
}

function maybeNotify(store, previous, row) {
  if (store === "logs" && !previous) notifyAdmins("journal_added", String(row.date || ""), "/journal", false);
  if (store === "workLogs" && !previous) {
    const task = db.prepare("select title from tasks where id = ?").get(row.taskId);
    notifyAdmins("work_logged", clipSubject(task?.title || ""), `/tasks/${row.taskId}`, false);
  }
  if (store !== "tasks") return;
  const title = clipSubject(row.title);
  if (!previous) notifyAdmins("task_created", title, `/tasks/${row.id}`, false);
  else if (previous.status !== row.status) notifyAdmins("task_moved", title, "/tasks", true);
}

function listNotifications(userId) {
  const items = db.prepare(
    `select id, actorId, actorName, kind, subject, count, href, readAt, createdAt
     from notifications where userId = ? order by createdAt desc limit 30`
  ).all(userId);
  const unread = db.prepare(
    "select count(*) as n from notifications where userId = ? and readAt is null"
  ).get(userId).n;
  return { items, unread };
}

function markNotificationRead(userId, id) {
  db.prepare(
    "update notifications set readAt = ? where id = ? and userId = ? and readAt is null"
  ).run(Date.now(), id, userId);
}

function markAllNotificationsRead(userId) {
  db.prepare(
    "update notifications set readAt = ? where userId = ? and readAt is null"
  ).run(Date.now(), userId);
}

function delOne(store, id) {
  assertStore(store);
  denyOtherFinance(store);
  if (store === "sprints") {
    if (!managerView()) throw fail("Forbidden", 403);
    const sprint = db.prepare("select * from sprints where id = ?").get(id);
    if (!sprint) throw fail("Not found", 404);
    if (sprint.status !== "planned") throw fail("Only a planned sprint can be deleted", 400);
    const remove = db.transaction(() => {
      db.prepare("update tasks set sprintId = null where sprintId = ?").run(id);
      db.prepare("update milestones set sprintId = null where sprintId = ?").run(id);
      db.prepare("delete from sprints where id = ?").run(id);
    });
    remove();
    recordActivity(sprint.userId || currentUserId(), currentActorId(), store, "deleted");
    notifyShare(store, sprint);
    return;
  }
  if (store === "milestones") {
    const milestone = db.prepare("select * from milestones where id = ?").get(id);
    if (!milestone) throw fail("Not found", 404);
    const project = db.prepare("select * from projects where id = ?").get(milestone.projectId);
    if (!canEditProject(project)) throw fail("Not found", 404);
    const result = db.prepare("delete from milestones where id = ?").run(id);
    if (result.changes) {
      appendScope(milestone.sprintId, {
        at: Date.now(),
        action: "remove",
        itemType: "milestone",
        itemId: id,
        points: cleanPoints(milestone.points),
      });
      recordActivity(milestone.userId || currentUserId(), currentActorId(), store, "deleted");
      notifyShare(store, milestone);
    }
    return;
  }
  if (store === "tasks" || store === "projects") {
    const rows = store === "tasks" ? visibleTaskRows() : visibleProjectRows();
    const row = rows.find((item) => item.id === id);
    if (!row) throw new Error("Not found");
    if (store === "projects" && row.userId !== currentUserId() && !actorIsAdmin()) throw new Error("Not found");
    if (store === "tasks" && !canWriteTask(row)) throw new Error("Not found");
    const result = db.prepare(`delete from ${store} where id = ? and userId = ?`).run(id, row.userId);
    if (result.changes) {
      if (store === "tasks") {
        db.prepare("delete from workLogs where taskId = ?").run(id);
        appendScope(row.sprintId, {
          at: Date.now(),
          action: "remove",
          itemType: "task",
          itemId: id,
          points: cleanPoints(row.points),
        });
      }
      if (store === "projects") {
        const gone = db.prepare("select id, sprintId, points from milestones where projectId = ?").all(id);
        for (const item of gone) {
          appendScope(item.sprintId, {
            at: Date.now(),
            action: "remove",
            itemType: "milestone",
            itemId: item.id,
            points: cleanPoints(item.points),
          });
        }
        db.prepare("delete from milestones where projectId = ?").run(id);
      }
      recordActivity(row.userId, currentActorId(), store, "deleted");
      notifyShare(store, row);
    }
    return;
  }
  if (store === "workLogs") {
    const existing = db.prepare("select * from workLogs where id = ?").get(id);
    if (!existing) throw new Error("Not found");
    const task = existing.taskId ? db.prepare("select * from tasks where id = ?").get(existing.taskId) : undefined;
    if (!task || !canWriteTask(task)) throw new Error("Not found");
    const result = db.prepare("delete from workLogs where id = ? and userId = ?").run(id, existing.userId);
    if (result.changes) {
      recordActivity(existing.userId, currentActorId(), store, "deleted");
      notifyShare(store, existing);
    }
    return;
  }
  const userId = currentUserId();
  const result = db.prepare(`delete from ${store} where id = ? and userId = ?`).run(ownedId(store, id), userId);
  if (result.changes) recordActivity(userId, currentActorId(), store, "deleted");
}

function clearAll() {
  const userId = currentUserId();
  const hidden = viewingOtherFinance();
  for (const table of TABLES) {
    if (hidden && FINANCE_STORES.includes(table)) continue;
    db.prepare(`delete from ${table} where userId = ?`).run(userId);
  }
  db.prepare("delete from user_config where userId = ?").run(userId);
  clearTimesheetRows(userId);
  recordActivity(userId, currentActorId(), "workspace", "cleared");
}

function clearStore(store) {
  assertStore(store);
  denyOtherFinance(store);
  const userId = currentUserId();
  db.prepare(`delete from ${store} where userId = ?`).run(userId);
  recordActivity(userId, currentActorId(), store, "cleared");
}

function exportAll() {
  const data = { version: 2, exportedAt: Date.now() };
  const hidden = viewingOtherFinance();
  for (const table of TABLES) {
    if (hidden && FINANCE_STORES.includes(table)) continue;
    data[table] = getAll(table, true);
  }
  data.timesheet = exportTimesheet();
  return data;
}

function importAll(data) {
  const scoped = userScope.getStore();
  const previous = scoped ? scoped.quiet : false;
  if (scoped) scoped.quiet = true;
  try {
    const hidden = viewingOtherFinance();
    for (const table of TABLES) {
      if (hidden && FINANCE_STORES.includes(table)) continue;
      const items = data[table];
      if (Array.isArray(items) && items.length > 0) {
        const insert = db.transaction((rows) => {
          for (const row of rows) {
            putOne(table, row);
          }
        });
        insert(items);
      }
    }
    importTimesheet(data);
  } finally {
    if (scoped) scoped.quiet = previous;
  }
  recordActivity(currentUserId(), currentActorId(), "workspace", "imported");
}

function getConfig(key) {
  const row = db.prepare("select value from user_config where userId = ? and key = ?").get(currentUserId(), key);
  return row ? row.value : null;
}

function setConfig(key, value) {
  db.prepare(
    "insert into user_config (userId, key, value) values (?, ?, ?) on conflict(userId, key) do update set value = excluded.value"
  ).run(currentUserId(), key, value);
}

function claimExistingData(adminId) {
  for (const table of TABLES) {
    if (table === "settings") continue;
    db.prepare(`update ${table} set userId = ? where userId is null or userId = ''`).run(adminId);
  }
  const global = db.prepare("select * from settings where id = 'global'").get();
  if (global) {
    const mine = db.prepare("select id from settings where id = ?").get(adminId);
    if (!mine) {
      const cols = Object.keys(global).filter((key) => key !== "id");
      const values = cols.map((key) => (key === "userId" ? adminId : global[key]));
      db.prepare(
        `insert into settings (id, ${cols.join(", ")}) values (${["?"].concat(cols.map(() => "?")).join(", ")})`
      ).run(adminId, ...values);
    }
    db.prepare("delete from settings where id = 'global'").run();
  }
  db.prepare("update settings set userId = ? where userId is null or userId = ''").run(adminId);
  const configs = db.prepare("select key, value from app_config").all();
  for (const row of configs) {
    db.prepare(
      "insert into user_config (userId, key, value) values (?, ?, ?) on conflict(userId, key) do nothing"
    ).run(adminId, row.key, row.value);
  }
}

function assertAccount(name, email, password) {
  const cleanName = String(name || "").trim();
  const cleanEmail = String(email || "").trim().toLowerCase();
  if (cleanName.length < 1 || cleanName.length > 80) throw new Error("Name is required");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) throw new Error("A valid email is required");
  if (typeof password !== "string" || password.length < 8 || password.length > 200) {
    throw new Error("Password must be at least 8 characters");
  }
  return { name: cleanName, email: cleanEmail, password };
}

function setupAdmin(input) {
  if (!needsSetup()) throw new Error("Setup is closed");
  const account = assertAccount(input.name, input.email, input.password);
  const creds = auth.hashPassword(account.password);
  const id = crypto.randomUUID();
  const tx = db.transaction(() => {
    db.prepare(
      `insert into users (id, name, email, passwordHash, passwordSalt, role, active, createdAt)
       values (?, ?, ?, ?, ?, 'admin', 1, ?)`
    ).run(id, account.name, account.email, creds.passwordHash, creds.passwordSalt, Date.now());
    claimExistingData(id);
  });
  tx();
  return publicUser(db.prepare("select id, name, email, role, active, createdAt from users where id = ?").get(id));
}

function checkPassword(user, password) {
  if (!dummyPassword) dummyPassword = auth.hashPassword("placeholder");
  if (!user) {
    auth.verifyPassword(password, dummyPassword.passwordSalt, dummyPassword.passwordHash);
    return false;
  }
  return auth.verifyPassword(password, user.passwordSalt, user.passwordHash);
}

function loginUser(email, password) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  const user = db.prepare("select * from users where email = ?").get(cleanEmail);
  const ok = checkPassword(user, password);
  if (!user || !user.active || !ok) return null;
  recordActivity(user.id, user.id, "account", "signed-in");
  return { user: publicUser(user), token: createSession(user.id) };
}

function createSession(userId) {
  const token = auth.sessionToken();
  db.prepare("insert into auth_sessions (tokenHash, userId, expiresAt) values (?, ?, ?)").run(
    auth.hashToken(token), userId, Date.now() + SESSION_MS
  );
  return token;
}

function userForToken(tokenHash) {
  const row = db.prepare(
    `select u.id, u.name, u.email, u.role, u.active, u.createdAt, u.avatar, s.expiresAt
     from auth_sessions s join users u on u.id = s.userId where s.tokenHash = ?`
  ).get(tokenHash);
  if (!row || row.expiresAt < Date.now() || !row.active) {
    if (row) db.prepare("delete from auth_sessions where tokenHash = ?").run(tokenHash);
    return null;
  }
  return publicUser(row);
}

function deleteSession(tokenHash) {
  db.prepare("delete from auth_sessions where tokenHash = ?").run(tokenHash);
}

function findUser(id) {
  const row = db.prepare("select id, name, email, role, active, createdAt, avatar from users where id = ?").get(id);
  return publicUser(row);
}

function setOwnAvatar(userId, avatar) {
  const user = db.prepare("select id from users where id = ?").get(userId);
  if (!user) throw new Error("Unknown user");
  if (avatar == null) {
    db.prepare("update users set avatar = null where id = ?").run(userId);
    return findUser(userId);
  }
  if (typeof avatar !== "string" || avatar.length > 120_000 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(avatar)) {
    throw new Error("Photo must be a small JPEG");
  }
  db.prepare("update users set avatar = ? where id = ?").run(avatar, userId);
  return findUser(userId);
}

function createMember(input) {
  const account = assertAccount(input.name, input.email, input.password);
  const creds = auth.hashPassword(account.password);
  const id = crypto.randomUUID();
  try {
    db.prepare(
      `insert into users (id, name, email, passwordHash, passwordSalt, role, active, createdAt)
       values (?, ?, ?, ?, ?, 'member', 1, ?)`
    ).run(id, account.name, account.email, creds.passwordHash, creds.passwordSalt, Date.now());
  } catch (error) {
    if (String(error.message).includes("UNIQUE")) throw new Error("That email is already in use");
    throw error;
  }
  return findUser(id);
}

function setUserActive(actorId, userId, active) {
  const user = db.prepare("select id, role from users where id = ?").get(userId);
  if (!user) throw new Error("Unknown user");
  if (!active && userId === actorId) throw new Error("You cannot disable your own account");
  if (!active && user.role === "admin") {
    const others = db.prepare(
      "select count(*) as n from users where role = 'admin' and active = 1 and id != ?"
    ).get(userId).n;
    if (!others) throw new Error("At least one active admin is required");
  }
  db.prepare("update users set active = ? where id = ?").run(active ? 1 : 0, userId);
  if (!active) db.prepare("delete from auth_sessions where userId = ?").run(userId);
  recordActivity(userId, actorId, "account", active ? "enabled" : "disabled");
  return findUser(userId);
}

function setUserPassword(actorId, userId, password) {
  const account = assertAccount("temp", "user@example.com", password);
  const user = db.prepare("select id from users where id = ?").get(userId);
  if (!user) throw new Error("Unknown user");
  const creds = auth.hashPassword(account.password);
  db.prepare("update users set passwordHash = ?, passwordSalt = ? where id = ?").run(
    creds.passwordHash, creds.passwordSalt, userId
  );
  db.prepare("delete from auth_sessions where userId = ?").run(userId);
  recordActivity(userId, actorId, "account", "set-password");
}

function updateOwnAccount(userId, tokenHash, input) {
  const user = db.prepare("select * from users where id = ?").get(userId);
  if (!user || !user.active) throw new Error("Unknown user");
  const name = String(input.name || "").trim();
  const email = String(input.email || "").trim().toLowerCase();
  if (name.length < 1 || name.length > 80) throw new Error("Name is required");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("A valid email is required");
  const nextPassword = typeof input.newPassword === "string" ? input.newPassword : "";
  const emailChanged = email !== user.email;
  if (nextPassword || emailChanged) {
    if (!checkPassword(user, String(input.currentPassword || ""))) {
      throw new Error("Current password is wrong");
    }
  }
  if (nextPassword && (nextPassword.length < 8 || nextPassword.length > 200)) {
    throw new Error("Password must be at least 8 characters");
  }
  const creds = nextPassword ? auth.hashPassword(nextPassword) : null;
  try {
    if (creds) {
      db.prepare(
        "update users set name = ?, email = ?, passwordHash = ?, passwordSalt = ? where id = ?"
      ).run(name, email, creds.passwordHash, creds.passwordSalt, userId);
      db.prepare("delete from auth_sessions where userId = ? and tokenHash != ?").run(userId, tokenHash);
    } else {
      db.prepare("update users set name = ?, email = ? where id = ?").run(name, email, userId);
    }
  } catch (error) {
    if (String(error.message).includes("UNIQUE")) throw new Error("That email is already in use");
    throw error;
  }
  recordActivity(userId, userId, "account", "updated");
  return findUser(userId);
}

function listUserJournals(userId) {
  if (!findUser(userId)) throw new Error("Unknown user");
  return db.prepare(
    `select id, userId, date, content, createdAt, mood, energy, adminNote, adminNoteAt, adminNoteBy
     from logs where userId = ? order by createdAt desc`
  ).all(userId);
}

function listMemberJournalCounts() {
  return db.prepare(
    `select u.id, u.name,
            (select count(*) from logs l where l.userId = u.id) as journalEntries
     from users u where u.role = 'member'
     order by u.name collate nocase`
  ).all();
}

function listMemberJournals(userId) {
  if (userId) {
    const user = findUser(userId);
    if (!user) throw new Error("Unknown user");
    if (user.role !== "member") return [];
  }
  const sql = `select l.id, l.userId, u.name as userName, l.date, l.content, l.createdAt, l.mood, l.energy,
                      l.adminNote, l.adminNoteAt, l.adminNoteBy
               from logs l join users u on u.id = l.userId
               where u.role = 'member'${userId ? " and l.userId = ?" : ""}
               order by l.createdAt desc`;
  return userId ? db.prepare(sql).all(userId) : db.prepare(sql).all();
}

function listJournalsByDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ""))) throw new Error("Invalid date");
  return db.prepare(
    `select l.id, l.userId, u.name as userName, l.date, l.content, l.createdAt, l.mood, l.energy,
            l.adminNote, l.adminNoteAt, l.adminNoteBy
     from logs l join users u on u.id = l.userId
     where l.date = ?
     order by l.createdAt desc`
  ).all(date);
}

function setLogAdminNote(actor, userId, logId, note) {
  if (!findUser(userId)) throw new Error("Unknown user");
  if (typeof note !== "string") throw new Error("Note must be text");
  const text = note.trim();
  if (text.length > 4000) throw new Error("Note is too long");
  const row = db.prepare("select id, date from logs where id = ? and userId = ?").get(logId, userId);
  if (!row) throw new Error("Not found");
  const adminNote = text || null;
  const adminNoteAt = text ? Date.now() : null;
  const adminNoteBy = text ? actor.name : null;
  db.prepare(
    "update logs set adminNote = ?, adminNoteAt = ?, adminNoteBy = ? where id = ? and userId = ?"
  ).run(adminNote, adminNoteAt, adminNoteBy, logId, userId);
  recordActivity(userId, actor.id, "logs", "noted");
  if (text && actor.id !== userId) {
    writeNotice(userId, actor, "journal_note", String(row.date || ""), "/journal", false);
    emitWorkspace({ type: "notification", userIds: [userId] });
  }
  emitWorkspace({ type: "changed", userIds: [userId] });
  return { id: logId, adminNote, adminNoteAt, adminNoteBy };
}

function countFor(sql, userId) {
  return db.prepare(sql).get(userId).n;
}

function latestChange(userId) {
  const queries = [
    "select max(updatedAt) as t from tasks where userId = ?",
    "select max(updatedAt) as t from notes where userId = ?",
    "select max(createdAt) as t from logs where userId = ?",
    "select max(startTime) as t from sessions where userId = ?",
  ];
  let latest = 0;
  for (const sql of queries) {
    const value = db.prepare(sql).get(userId).t;
    if (value > latest) latest = value;
  }
  return latest || null;
}

function dateKey(ts) {
  const d = new Date(ts);
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
}

function listDirectory() {
  return db.prepare("select id, name from users where active = 1 order by name collate nocase").all();
}

function listPeople() {
  const users = db.prepare(
    "select id, name, email, role, active, createdAt from users order by createdAt asc"
  ).all();
  const now = Date.now();
  const week = now - 7 * 24 * 60 * 60 * 1000;
  const weekKey = dateKey(week);
  return users.map((user) => {
    const seconds = db.prepare(
      "select coalesce(sum(duration), 0) as n from sessions where userId = ? and type = 'focus' and startTime >= ?"
    ).get(user.id, week).n;
    return {
      ...publicUser(user),
      openTasks: countFor(
        "select count(*) as n from tasks where userId = ? and status != 'done' and archived = 0",
        user.id
      ),
      overdueTasks: countFor(
        "select count(*) as n from tasks where userId = ? and status != 'done' and archived = 0 and deadline is not null and deadline < " + now,
        user.id
      ),
      tasksDone7d: countFor(
        "select count(*) as n from tasks where userId = ? and completedAt is not null and completedAt >= " + week,
        user.id
      ),
      journalEntries: countFor("select count(*) as n from logs where userId = ?", user.id),
      notes: countFor("select count(*) as n from notes where userId = ? and status != 'trashed'", user.id),
      learningSessions7d: countFor(
        "select count(*) as n from learningSessions where userId = ? and date >= '" + weekKey + "'",
        user.id
      ),
      focusMinutes: Math.round(seconds / 60),
      lastChange: latestChange(user.id),
    };
  });
}

function adminOverview() {
  const people = listPeople();
  const days = [];
  for (let i = 13; i >= 0; i--) {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - i);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    days.push({
      date: start.toLocaleDateString("en-US", { month: "short", day: "numeric" }),
      start: start.getTime(),
      end: end.getTime(),
      tasksDone: 0,
    });
  }
  const doneRows = db.prepare(
    "select completedAt from tasks where completedAt is not null and completedAt >= ?"
  ).all(days[0].start);
  for (const row of doneRows) {
    const bucket = days.find((day) => row.completedAt >= day.start && row.completedAt < day.end);
    if (bucket) bucket.tasksDone += 1;
  }
  return {
    people: people.length,
    activeAccounts: people.filter((person) => person.active).length,
    openTasks: people.reduce((sum, person) => sum + person.openTasks, 0),
    overdueTasks: people.reduce((sum, person) => sum + person.overdueTasks, 0),
    focusMinutes: people.reduce((sum, person) => sum + person.focusMinutes, 0),
    focusByPerson: people.map((person) => ({ name: person.name, minutes: person.focusMinutes })),
    tasksPerDay: days.map(({ date, tasksDone }) => ({ date, tasksDone })),
    byPerson: people,
  };
}

function listActivity(limit = ACTIVITY_KEEP) {
  return db.prepare(
    `select a.userId, a.actorId, a.area, a.action, a.count, a.at,
            u.name as userName, actor.name as actorName
     from activity a
     left join users u on u.id = a.userId
     left join users actor on actor.id = a.actorId
     where a.area not in ('accounts', 'transactions', 'categories', 'budgets', 'savingsGoals')
     order by a.at desc
     limit ?`
  ).all(Math.min(ACTIVITY_KEEP, Math.max(1, limit)));
}

function timesheetFail(message, status) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function timesheetDaySpan(from, to) {
  const [fromYear, fromMonth, fromDate] = String(from).split("-").map(Number);
  const [toYear, toMonth, toDate] = String(to).split("-").map(Number);
  const start = Date.UTC(fromYear, fromMonth - 1, fromDate);
  const end = Date.UTC(toYear, toMonth - 1, toDate);
  return Math.round((end - start) / 86400000);
}

function readTimesheetPolicy() {
  const row = db.prepare("select expectedHoursPerDay, weekHolidays from timesheet_policies where id = 'workplace'").get();
  if (!row) return { expectedHoursPerDay: 8, weekHolidays: [] };
  let holidays = [];
  try {
    holidays = JSON.parse(row.weekHolidays || "[]");
  } catch {
    holidays = [];
  }
  if (!Array.isArray(holidays)) holidays = [];
  const hours = Number(row.expectedHoursPerDay);
  return {
    expectedHoursPerDay: Number.isFinite(hours) && hours > 0 ? hours : 8,
    weekHolidays: [...new Set(holidays.map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))].sort((a, b) => a - b),
  };
}

function timesheetEmployees(actor) {
  if (actor.role !== "admin") return [{ id: actor.id, name: actor.name }];
  return db.prepare("select id, name from users where active = 1 order by name collate nocase").all();
}

function assertTimesheetActor(actor, userId) {
  if (!userId || typeof userId !== "string") throw timesheetFail("Unknown user", 404);
  if (actor.role !== "admin" && userId !== actor.id) throw timesheetFail("Forbidden", 403);
  const user = db.prepare("select id, name, active from users where id = ?").get(userId);
  if (!user || !user.active) throw timesheetFail("Unknown user", 404);
  if (actor.role !== "admin" && user.id !== actor.id) throw timesheetFail("Forbidden", 403);
  return user;
}

function presentEntry(row) {
  return {
    id: row.id,
    userId: row.userId,
    date: row.date,
    startHour: row.startHour == null ? null : Number(row.startHour),
    startMinute: row.startHour == null ? null : Number(row.startMinute) || 0,
    endHour: row.endHour == null ? null : Number(row.endHour),
    endMinute: row.endHour == null ? null : Number(row.endMinute) || 0,
    breakHours:
      Number(row.breakSet) || Number(row.breakHours) ? Number(row.breakHours) || 0 : null,
    notes: row.notes || "",
    transportation: row.transportation == null ? null : Number(row.transportation),
  };
}

function presentVacation(row) {
  return {
    id: row.id,
    userId: row.userId,
    date: row.date,
    note: row.note || "",
  };
}

function parseOptionalHour(value) {
  if (value == null || value === "") return null;
  const hour = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) throw new Error("Enter a valid hour");
  return hour;
}

function parseMinute(hour, value) {
  if (hour == null) return null;
  if (value == null || value === "") return 0;
  const minute = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(minute) || minute < 0 || minute > 59) throw new Error("Enter a valid minute");
  return minute;
}

function parseBreakHours(value) {
  if (value == null || value === "") return null;
  const hours = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(hours) || hours < 0 || hours > 24) throw new Error("Enter a valid break");
  return Math.round(hours * 100) / 100;
}

function parseTransportation(value) {
  if (value == null || value === "") return null;
  const amount = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(amount) || amount < 0 || amount > 1000000000) {
    throw new Error("Enter a valid transportation amount");
  }
  return Math.round(amount * 100) / 100;
}

function upsertTimesheetEntry(userId, body) {
  const date = String(body.date || "");
  dayStart(date);
  const startHour = parseOptionalHour(body.startHour);
  const endHour = parseOptionalHour(body.endHour);
  const startMinute = parseMinute(startHour, body.startMinute);
  const endMinute = parseMinute(endHour, body.endMinute);
  const breakHours = parseBreakHours(body.breakHours);
  const storedBreak = breakHours == null ? 0 : breakHours;
  const transportation = parseTransportation(body.transportation);
  const notes = String(body.notes ?? "").trim().slice(0, 2000);
  if ((startHour == null) !== (endHour == null)) throw new Error("Set both start and end time");
  const shiftHours = startHour == null
    ? null
    : Math.round(((endHour * 60 + endMinute - (startHour * 60 + startMinute)) / 60) * 100) / 100;
  if (shiftHours != null && shiftHours <= 0) throw new Error("End time must be after start time");
  if (startHour == null && storedBreak > 0) throw new Error("Set both start and end time");
  if (shiftHours != null && storedBreak > shiftHours) {
    throw new Error("Break cannot be longer than the shift");
  }
  const existing = db.prepare("select id from timesheet_entries where userId = ? and date = ?").get(userId, date);
  const empty = startHour == null && breakHours == null && !notes && transportation == null;
  if (empty) {
    if (existing) db.prepare("delete from timesheet_entries where id = ?").run(existing.id);
    return { deleted: true, userId, date };
  }
  const requestedId = typeof body.id === "string" && body.id ? body.id : "";
  const id = existing
    ? existing.id
    : (requestedId && !db.prepare("select id from timesheet_entries where id = ?").get(requestedId)
      ? requestedId
      : crypto.randomUUID());
  db.prepare(
    `insert into timesheet_entries
      (id, userId, date, startHour, startMinute, endHour, endMinute, breakHours, breakSet, notes, transportation, updatedAt)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     on conflict(userId, date) do update set
      startHour = excluded.startHour,
      startMinute = excluded.startMinute,
      endHour = excluded.endHour,
      endMinute = excluded.endMinute,
      breakHours = excluded.breakHours,
      breakSet = excluded.breakSet,
      notes = excluded.notes,
      transportation = excluded.transportation,
      updatedAt = excluded.updatedAt`
  ).run(
    id,
    userId,
    date,
    startHour,
    startMinute,
    endHour,
    endMinute,
    storedBreak,
    breakHours == null ? 0 : 1,
    notes,
    transportation,
    Date.now(),
  );
  return presentEntry(db.prepare("select * from timesheet_entries where userId = ? and date = ?").get(userId, date));
}

function readTimesheet(actor, query) {
  const from = String(query.from || "");
  const to = String(query.to || "");
  dayStart(from);
  dayStart(to);
  if (to < from) throw new Error("The end date is before the start date");
  if (timesheetDaySpan(from, to) > 366) throw new Error("Pick a shorter range");
  const user = assertTimesheetActor(actor, query.userId || actor.id);
  const vacations = db.prepare(
    "select id, userId, date, note from timesheet_vacations where userId = ? and date >= ? and date <= ? order by date"
  ).all(user.id, from, to).map(presentVacation);
  const entries = db.prepare(
    "select * from timesheet_entries where userId = ? and date >= ? and date <= ? order by date"
  ).all(user.id, from, to).map(presentEntry);
  return {
    employees: timesheetEmployees(actor),
    user: { id: user.id, name: user.name },
    policy: readTimesheetPolicy(),
    vacations,
    entries,
  };
}

function saveTimesheetPolicy(actor, body) {
  if (!actor || actor.role !== "admin") throw timesheetFail("Forbidden", 403);
  const hours = Number(body.expectedHoursPerDay);
  if (!Number.isFinite(hours) || hours <= 0 || hours > 24) throw new Error("Enter the hours per day");
  const expectedHoursPerDay = Math.round(hours * 100) / 100;
  const raw = Array.isArray(body.weekHolidays) ? body.weekHolidays : [];
  const weekHolidays = [...new Set(raw.map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))].sort((a, b) => a - b);
  db.prepare(
    `insert into timesheet_policies (id, expectedHoursPerDay, weekHolidays, updatedAt)
     values ('workplace', ?, ?, ?)
     on conflict(id) do update set
      expectedHoursPerDay = excluded.expectedHoursPerDay,
      weekHolidays = excluded.weekHolidays,
      updatedAt = excluded.updatedAt`
  ).run(expectedHoursPerDay, JSON.stringify(weekHolidays), Date.now());
  return readTimesheetPolicy();
}

function saveTimesheetEntry(actor, body) {
  const user = assertTimesheetActor(actor, typeof body.userId === "string" && body.userId ? body.userId : actor.id);
  return upsertTimesheetEntry(user.id, body);
}

function upsertTimesheetVacation(userId, body) {
  const date = String(body.date || "");
  dayStart(date);
  const note = String(body.note ?? "").trim().slice(0, 200);
  const existing = db.prepare("select id from timesheet_vacations where userId = ? and date = ?").get(userId, date);
  if (existing) {
    db.prepare("update timesheet_vacations set note = ? where id = ?").run(note, existing.id);
  } else {
    const requestedId = typeof body.id === "string" && body.id ? body.id : "";
    const id = requestedId && !db.prepare("select id from timesheet_vacations where id = ?").get(requestedId)
      ? requestedId
      : crypto.randomUUID();
    db.prepare(
      "insert into timesheet_vacations (id, userId, date, note, createdAt) values (?, ?, ?, ?, ?)"
    ).run(id, userId, date, note, Date.now());
  }
  return presentVacation(
    db.prepare("select id, userId, date, note from timesheet_vacations where userId = ? and date = ?").get(userId, date)
  );
}

function addTimesheetVacation(actor, body) {
  if (!actor || actor.role !== "admin") throw timesheetFail("Forbidden", 403);
  const user = assertTimesheetActor(actor, body.userId);
  return upsertTimesheetVacation(user.id, body);
}

function deleteTimesheetVacation(actor, id) {
  if (!actor || actor.role !== "admin") throw timesheetFail("Forbidden", 403);
  if (!id) throw timesheetFail("Not found", 404);
  const result = db.prepare("delete from timesheet_vacations where id = ?").run(id);
  if (!result.changes) throw timesheetFail("Not found", 404);
  return { ok: true };
}

function clearTimesheetRows(userId) {
  db.prepare("delete from timesheet_entries where userId = ?").run(userId);
  db.prepare("delete from timesheet_vacations where userId = ?").run(userId);
}

function exportTimesheet() {
  const userId = currentUserId();
  const full = actorIsAdmin() && currentActorId() === userId;
  const entries = full
    ? db.prepare("select * from timesheet_entries order by date").all()
    : db.prepare("select * from timesheet_entries where userId = ? order by date").all(userId);
  const vacations = full
    ? db.prepare("select id, userId, date, note from timesheet_vacations order by date").all()
    : db.prepare("select id, userId, date, note from timesheet_vacations where userId = ? order by date").all(userId);
  return {
    policy: readTimesheetPolicy(),
    entries: entries.map(presentEntry),
    vacations: vacations.map(presentVacation),
  };
}

function importTimesheet(data) {
  const bundle = data && data.timesheet;
  if (!bundle || typeof bundle !== "object") return;
  const userId = currentUserId();
  const actorId = currentActorId();
  const adminOwn = actorIsAdmin() && actorId === userId;
  if (adminOwn && bundle.policy) saveTimesheetPolicy({ role: "admin" }, bundle.policy);
  const entries = Array.isArray(bundle.entries) ? bundle.entries : [];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    if (!adminOwn && entry.userId && entry.userId !== userId) continue;
    const owner = adminOwn && typeof entry.userId === "string" && entry.userId ? entry.userId : userId;
    if (!db.prepare("select id from users where id = ?").get(owner)) continue;
    upsertTimesheetEntry(owner, entry);
  }
  const vacations = Array.isArray(bundle.vacations) ? bundle.vacations : [];
  for (const vacation of vacations) {
    if (!vacation || typeof vacation !== "object") continue;
    if (!adminOwn && vacation.userId && vacation.userId !== userId) continue;
    const owner = adminOwn && typeof vacation.userId === "string" && vacation.userId ? vacation.userId : userId;
    if (!db.prepare("select id from users where id = ?").get(owner)) continue;
    upsertTimesheetVacation(owner, vacation);
  }
}

function parseRow(row) {
  const parsed = {};
  for (const [key, val] of Object.entries(row)) {
    parsed[key] = deserializeValue(val);
  }
  return parsed;
}

function serializeValue(val) {
  if (val === null || val === undefined) return null;
  if (typeof val === "boolean") return val ? 1 : 0;
  if (Array.isArray(val) || (typeof val === "object" && !(val instanceof Date))) {
    return JSON.stringify(val);
  }
  return val;
}

function deserializeValue(val) {
  if (val === null || val === undefined) return undefined;
  if (typeof val === "string") {
    try {
      const parsed = JSON.parse(val);
      if (Array.isArray(parsed) || (typeof parsed === "object" && parsed !== null)) {
        return parsed;
      }
    } catch {}
    return val;
  }
  return val;
}

module.exports = {
  TABLES,
  getDataDir,
  getDbPath,
  getSnapshotPath,
  writeSnapshot,
  initDatabase,
  openAt,
  withUser,
  getAll,
  getOne,
  putOne,
  delOne,
  startSprint,
  closeSprint,
  clearAll,
  clearStore,
  exportAll,
  importAll,
  getConfig,
  setConfig,
  needsSetup,
  setupAdmin,
  loginUser,
  userForToken,
  deleteSession,
  findUser,
  createMember,
  setUserActive,
  setUserPassword,
  updateOwnAccount,
  setOwnAvatar,
  listPeople,
  listUserJournals,
  listMemberJournalCounts,
  listMemberJournals,
  listJournalsByDate,
  setLogAdminNote,
  onWorkspaceEvent,
  listNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  listDirectory,
  adminOverview,
  listActivity,
  deleteActivityRange,
  readTimesheet,
  saveTimesheetPolicy,
  saveTimesheetEntry,
  addTimesheetVacation,
  deleteTimesheetVacation,
};
