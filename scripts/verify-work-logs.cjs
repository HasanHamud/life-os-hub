const fs = require("fs");
const os = require("os");
const path = require("path");
const database = require("../server/database.cjs");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "life-os-work-logs-"));
database.openAt(path.join(dir, "life-os.db"));

function fail(message) {
  console.error("FAIL:", message);
  process.exit(1);
}

const admin = database.setupAdmin({
  name: "Ada",
  email: "ada@example.com",
  password: "admin-pass-123",
});
const amina = database.createMember({
  name: "Amina",
  email: "amina@example.com",
  password: "member-pass-123",
});
const bilal = database.createMember({
  name: "Bilal",
  email: "bilal@example.com",
  password: "member-pass-123",
});
const camille = database.createMember({
  name: "Camille",
  email: "camille@example.com",
  password: "member-pass-123",
});

const now = Date.now();

database.withUser(admin.id, () => {
  database.putOne("projects", {
    id: "shared-project",
    name: "Shared",
    memberIds: [amina.id, bilal.id],
    createdAt: now,
  });
  database.putOne("tasks", {
    id: "shared-task",
    title: "Shared task",
    status: "todo",
    priority: "med",
    projectId: "shared-project",
    assigneeIds: [amina.id, bilal.id],
    tagIds: [],
    createdAt: now,
    updatedAt: now,
  });
});

database.withUser(amina.id, () => {
  database.putOne("tasks", {
    id: "personal-task",
    title: "Amina personal",
    status: "todo",
    priority: "low",
    projectId: null,
    tagIds: [],
    createdAt: now,
    updatedAt: now,
  });
  database.putOne("logs", {
    id: "journal-1",
    date: "2026-12-06",
    content: "Journal stays put",
    relatedTaskIds: ["personal-task"],
    createdAt: now,
  });
  const created = database.putOne("workLogs", {
    id: "personal-log",
    taskId: "personal-task",
    date: "2026-12-06",
    content: "  Wrote the notes  ",
    minutes: 25,
    authorId: "spoofed",
    userId: "spoofed",
    createdAt: now,
  });
  if (created.authorId !== amina.id) fail("create kept a spoofed author");
  if (created.userId !== amina.id) fail("personal log was not stored with its owner");
  if (created.content !== "Wrote the notes") fail("content was not trimmed");
});

const hidden = database.withUser(bilal.id, () => database.getAll("workLogs"));
if (hidden.some((row) => row.id === "personal-log")) fail("another member can read a personal work log");
if (database.withUser(bilal.id, () => database.getOne("workLogs", "personal-log"))) {
  fail("another member can open a personal work log");
}
try {
  database.withUser(bilal.id, () => database.delOne("workLogs", "personal-log"));
  fail("another member deleted a personal work log");
} catch (error) {
  if (error.message !== "Not found") fail(error.message);
}
try {
  database.withUser(bilal.id, () => database.putOne("workLogs", {
    id: "personal-log",
    taskId: "shared-task",
    date: "2026-12-06",
    content: "Stolen",
    createdAt: now,
  }));
  fail("another member rewrote a personal work log");
} catch (error) {
  if (error.message !== "Not found") fail(error.message);
}

const shared = database.withUser(amina.id, () => database.putOne("workLogs", {
  id: "shared-log",
  taskId: "shared-task",
  date: "2026-12-05",
  content: "Moved the shared task",
  minutes: 40,
  authorId: "spoofed",
  createdAt: now - 1000,
}));
if (shared.authorId !== amina.id) fail("shared log kept a spoofed author");
if (shared.userId !== admin.id) fail("shared log was not stored with the task owner");

const seenByPartner = database.withUser(bilal.id, () => database.getAll("workLogs"));
if (!seenByPartner.some((row) => row.id === "shared-log")) fail("assignee cannot read the shared work log");
const added = database.withUser(bilal.id, () => database.putOne("workLogs", {
  id: "shared-log-2",
  taskId: "shared-task",
  date: "2026-12-06",
  content: "Bilal continued it",
  createdAt: now,
}));
if (added.authorId !== bilal.id || added.userId !== admin.id) fail("partner log was not attributed correctly");
if (added.minutes != null) fail("omitted minutes were stored");

const edited = database.withUser(bilal.id, () => database.putOne("workLogs", {
  id: "shared-log",
  taskId: "shared-task",
  date: "2026-12-05",
  content: "Moved the shared task, updated",
  minutes: 40,
  authorId: bilal.id,
  createdAt: now,
}));
if (edited.authorId !== amina.id) fail("edit replaced the original author");
if (edited.createdAt !== shared.createdAt) fail("edit replaced createdAt");
if (edited.content !== "Moved the shared task, updated") fail("edit did not save content");

const outsider = database.withUser(camille.id, () => database.getAll("workLogs"));
if (outsider.some((row) => row.taskId === "shared-task" || row.id === "personal-log")) {
  fail("outsider can read a work log");
}
try {
  database.withUser(camille.id, () => database.putOne("workLogs", {
    id: "outsider-log",
    taskId: "shared-task",
    date: "2026-12-06",
    content: "Should fail",
    createdAt: now,
  }));
  fail("outsider wrote a work log");
} catch (error) {
  if (error.message !== "Not found") fail(error.message);
}

try {
  database.withUser(amina.id, () => database.putOne("workLogs", {
    id: "blank-log",
    taskId: "personal-task",
    date: "2026-12-06",
    content: "   ",
    createdAt: now,
  }));
  fail("blank work log was stored");
} catch (error) {
  if (error.message !== "Write what you did") fail(error.message);
}
try {
  database.withUser(amina.id, () => database.putOne("workLogs", {
    id: "bad-minutes",
    taskId: "personal-task",
    date: "2026-12-06",
    content: "Too small",
    minutes: -5,
    createdAt: now,
  }));
  fail("negative minutes were stored");
} catch (error) {
  if (error.message !== "Minutes must be zero or more") fail(error.message);
}

const notices = database.listNotifications(admin.id).items.filter((row) => row.kind === "work_logged");
if (!notices.some((row) => row.href === "/tasks/shared-task" && row.subject === "Shared task")) {
  fail("admin was not notified about the shared work log");
}

const aminaOwned = database.withUser(amina.id, () => database.getAll("workLogs", true));
if (!aminaOwned.some((row) => row.id === "personal-log")) fail("owner export missed the personal log");
if (aminaOwned.some((row) => row.id === "shared-log")) fail("owner export included another workspace's log");

database.withUser(amina.id, () => database.delOne("tasks", "personal-task"));
const afterPersonal = database.withUser(amina.id, () => database.getAll("workLogs"));
if (afterPersonal.some((row) => row.taskId === "personal-task")) fail("deleting a task left its work log");
const journal = database.withUser(amina.id, () => database.getAll("logs"));
if (journal.length !== 1 || journal[0].id !== "journal-1" || journal[0].content !== "Journal stays put") {
  fail("task delete changed the journal");
}
if (journal[0].relatedTaskIds.join() !== "personal-task") fail("journal task link was rewritten");

database.withUser(admin.id, () => database.delOne("tasks", "shared-task"));
const afterShared = database.withUser(bilal.id, () => database.getAll("workLogs"));
if (afterShared.length) fail("deleting a shared task left work logs");
const journalAfter = database.withUser(amina.id, () => database.getAll("logs"));
if (journalAfter.length !== 1 || journalAfter[0].content !== "Journal stays put") fail("shared delete changed the journal");

console.log("ok");
