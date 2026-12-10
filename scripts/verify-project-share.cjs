const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const root = path.join(__dirname, "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "life-os-share-"));
const dbPath = path.join(dir, "life-os.db");
const port = 9136;
const password = "share-pass-123";

function fail(message) {
  console.error("FAIL:", message);
  process.exitCode = 1;
  throw new Error(message);
}

function cookieFrom(res) {
  const raw = res.headers.get("set-cookie") || "";
  const match = raw.match(/life_os_session=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : "";
}

async function api(pathname, { method = "GET", body, cookie, user } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (cookie) headers.Cookie = `life_os_session=${encodeURIComponent(cookie)}`;
  if (user) headers["X-Life-Os-User"] = user;
  const res = await fetch(`http://127.0.0.1:${port}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = text; }
  }
  return { status: res.status, data, cookie: cookieFrom(res) };
}

function has(list, id) {
  return list.status === 200 && Array.isArray(list.data) && list.data.some((row) => row.id === id);
}

async function main() {
  const env = { ...process.env, LIFE_OS_DB: dbPath, PORT: String(port) };
  const child = spawn(process.execPath, ["server/index.cjs"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
  let logs = "";
  child.stdout.on("data", (chunk) => { logs += chunk; });
  child.stderr.on("data", (chunk) => { logs += chunk; });
  const stop = () => { try { child.kill(); } catch { /* already stopped */ } };
  process.on("exit", stop);

  const started = Date.now();
  while (!logs.includes("Listening") && Date.now() - started < 15000) {
    if (child.exitCode != null) fail(logs || "Server exited");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!logs.includes("Listening")) fail(logs || "Server did not start");

  const setup = await api("/api/auth/setup", {
    method: "POST",
    body: { name: "Ada Manager", email: "ada-share@example.com", password },
  });
  if (setup.status !== 200) fail(`Setup failed ${setup.status}`);
  const admin = setup.cookie;

  async function member(name, email) {
    const created = await api("/api/admin/people", {
      method: "POST",
      cookie: admin,
      body: { name, email, password },
    });
    if (created.status !== 200) fail(`Create ${name} failed ${created.status} ${JSON.stringify(created.data)}`);
    const login = await api("/api/auth/login", { method: "POST", body: { email, password } });
    if (login.status !== 200) fail(`${name} login failed`);
    return { id: created.data.id, cookie: login.cookie };
  }

  const a = await member("Amina", "amina-share@example.com");
  const b = await member("Bilal", "bilal-share@example.com");
  const c = await member("Camille", "camille-share@example.com");
  const now = Date.now();

  const project = await api("/api/projects", {
    method: "PUT",
    cookie: admin,
    body: { id: "shared-project", name: "Shared", memberIds: [a.id, b.id], createdAt: now },
  });
  if (project.status !== 200 || project.data.userId !== setup.data.user.id) fail("Project was not stored on the manager");
  if (!project.data.memberIds.includes(a.id) || !project.data.memberIds.includes(b.id)) fail("Project members were not saved");

  const task = await api("/api/tasks", {
    method: "PUT",
    cookie: admin,
    body: {
      id: "shared-task", title: "Shared task", status: "todo", priority: "med",
      projectId: "shared-project", createdAt: now, updatedAt: now,
    },
  });
  if (task.status !== 200 || task.data.userId !== setup.data.user.id) fail("Project task was not stored on the manager");
  if (!Array.isArray(task.data.assigneeIds) || task.data.assigneeIds.length) fail("New task should start unassigned");

  for (const person of [a, b]) {
    const tasks = await api("/api/tasks", { cookie: person.cookie });
    const projects = await api("/api/projects", { cookie: person.cookie });
    const hidden = await api("/api/tasks/shared-task", { cookie: person.cookie });
    if (has(tasks, "shared-task") || hidden.status !== 404 || !has(projects, "shared-project")) {
      fail("Project member can see an unassigned task");
    }
  }
  const hiddenTasks = await api("/api/tasks", { cookie: c.cookie });
  const hiddenProjects = await api("/api/projects", { cookie: c.cookie });
  if (has(hiddenTasks, "shared-task") || has(hiddenProjects, "shared-project")) fail("Unassigned member can see the project");

  const blockedEarly = await api("/api/tasks", {
    method: "PUT",
    cookie: b.cookie,
    body: { ...task.data, status: "in_progress" },
  });
  if (blockedEarly.status === 200) fail("Unassigned project member updated the task");

  const assigned = await api("/api/tasks", {
    method: "PUT",
    cookie: admin,
    body: { ...task.data, assigneeIds: [a.id, b.id] },
  });
  if (assigned.status !== 200 || !assigned.data.assigneeIds.includes(a.id) || !assigned.data.assigneeIds.includes(b.id)) {
    fail("Manager could not assign two people");
  }
  if (assigned.data.assigneeId) fail("Legacy assignee was kept");

  for (const person of [a, b]) {
    const tasks = await api("/api/tasks", { cookie: person.cookie });
    const opened = await api("/api/tasks/shared-task", { cookie: person.cookie });
    if (!has(tasks, "shared-task") || opened.status !== 200) fail("Assignee cannot see the task");
  }
  const stillHidden = await api("/api/tasks/shared-task", { cookie: c.cookie });
  const stillHiddenList = await api("/api/tasks", { cookie: c.cookie });
  if (stillHidden.status !== 404 || has(stillHiddenList, "shared-task")) fail("Unassigned member can see the task");

  const sharedUpdate = await api("/api/tasks", {
    method: "PUT",
    cookie: b.cookie,
    body: { ...assigned.data, status: "in_progress" },
  });
  if (sharedUpdate.status !== 200 || sharedUpdate.data.status !== "in_progress" || sharedUpdate.data.userId !== setup.data.user.id) {
    fail("Assignee could not update the project task");
  }

  const reassign = await api("/api/tasks", {
    method: "PUT",
    cookie: b.cookie,
    body: { ...assigned.data, assigneeIds: [c.id], status: "in_progress" },
  });
  if (reassign.status !== 200 || !reassign.data.assigneeIds.includes(a.id) || !reassign.data.assigneeIds.includes(b.id) || reassign.data.assigneeIds.includes(c.id)) {
    fail("Assignee changed who the task is assigned to");
  }
  const afterReassign = await api("/api/tasks", { cookie: c.cookie });
  if (has(afterReassign, "shared-task")) fail("Assignee shared the task with someone else");

  const personal = await api("/api/tasks", {
    method: "PUT",
    cookie: a.cookie,
    body: {
      id: "personal-task", title: "Amina personal", status: "todo", priority: "low",
      projectId: null, createdAt: now, updatedAt: now,
    },
  });
  if (personal.status !== 200 || personal.data.userId !== a.id || personal.data.createdBy !== a.id) fail("Personal task was not stored on the member");
  const managerTasks = await api("/api/tasks", { cookie: admin });
  if (!has(managerTasks, "personal-task") || !has(managerTasks, "shared-task")) fail("Manager cannot see a member task");
  const otherTasks = await api("/api/tasks", { cookie: b.cookie });
  const personalHidden = await api("/api/tasks/personal-task", { cookie: b.cookie });
  if (has(otherTasks, "personal-task") || personalHidden.status !== 404) fail("Another member can see a personal task");

  const moved = await api("/api/tasks", {
    method: "PUT",
    cookie: a.cookie,
    body: { ...personal.data, status: "done" },
  });
  if (moved.status !== 200 || moved.data.status !== "done" || moved.data.userId !== a.id) fail("Member could not update their own task");

  const handed = await api("/api/tasks", {
    method: "PUT",
    cookie: a.cookie,
    body: {
      id: "handed-task", title: "For Bilal", status: "todo", priority: "med",
      projectId: null, assigneeIds: [b.id], createdAt: now, updatedAt: now,
    },
  });
  if (handed.status !== 200 || !handed.data.assigneeIds.includes(b.id)) fail("Creator could not assign someone");
  const handedTo = await api("/api/tasks", { cookie: b.cookie });
  const handedHidden = await api("/api/tasks", { cookie: c.cookie });
  const handedManager = await api("/api/tasks", { cookie: admin });
  if (!has(handedTo, "handed-task") || has(handedHidden, "handed-task") || !has(handedManager, "handed-task")) {
    fail("A task created by a member was not limited to that member, the assignee, and the manager");
  }

  const blocked = await api("/api/tasks", {
    method: "PUT",
    cookie: c.cookie,
    body: { ...assigned.data, title: "Stolen" },
  });
  if (blocked.status === 200) fail("Unassigned member updated the project task");

  const adminExport = JSON.stringify((await api("/api/export", { cookie: admin })).data);
  if (adminExport.includes("personal-task") || adminExport.includes("Amina personal")) fail("Manager export copied a member task");
  const memberExport = JSON.stringify((await api("/api/export", { cookie: a.cookie })).data);
  if (memberExport.includes("shared-task") || memberExport.includes("shared-project")) fail("Member export copied the shared project");

  stop();
  console.log("shared project visibility ok");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
