/**
 * Fills a throwaway Jawary database with fictional portfolio data.
 * Point the server at that database with LIFE_OS_DB before running this.
 *
 * The first account has to be an admin. Admins are sent to the journals
 * review page, so the screenshots sign in as Nora Hale, a member.
 * The admin account is only used to create Nora and never appears in a shot.
 */
const base = process.env.PORTFOLIO_BASE || "http://127.0.0.1:9091";
const password = "portfolio-demo";
const admin = { name: "Studio", email: "studio@example.com", password };
const nora = { name: "Nora Hale", email: "nora@example.com", password };

const jar = new Map();

function cookieHeader() {
  return [...jar.entries()].map(([key, value]) => `${key}=${value}`).join("; ");
}

function remember(res) {
  const lines = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  for (const line of lines) {
    const pair = line.split(";")[0];
    const index = pair.indexOf("=");
    if (index > 0) jar.set(pair.slice(0, index).trim(), pair.slice(index + 1).trim());
  }
}

async function api(method, path, body) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(jar.size ? { Cookie: cookieHeader() } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  remember(res);
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    const message = data && data.error ? data.error : text || res.statusText;
    throw new Error(`${method} ${path} failed (${res.status}): ${message}`);
  }
  return data;
}

function shift(days, hour = 9, minute = 0) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  date.setHours(hour, minute, 0, 0);
  return date.getTime();
}

function ymd(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function monthStamp(day, hour = 12) {
  const now = new Date();
  const last = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const clamped = Math.min(Math.max(1, day), last, now.getDate());
  return new Date(now.getFullYear(), now.getMonth(), clamped, hour, 0, 0, 0).getTime();
}

function build() {
  const now = Date.now();
  const projects = [
    {
      id: "proj-harbor",
      name: "Harbor Atlas",
      description: "A sample map for coastline notes and shared field marks.",
      color: "#6E9A9B",
      icon: "Globe",
      category: "Work",
      pinned: true,
      startDate: shift(-20),
      targetDate: shift(21),
      milestones: [
        { id: "ms-tiles", title: "Map tiles", date: shift(-10), done: true },
        { id: "ms-notes", title: "Field notes", date: shift(7), done: false },
        { id: "ms-share", title: "Share links", date: shift(14), done: false },
      ],
      createdAt: shift(-20),
    },
    {
      id: "proj-notes",
      name: "Northline Notes",
      description: "A quiet place to keep weekly writing.",
      color: "#C4A35A",
      icon: "PenLine",
      category: "Personal",
      pinned: false,
      startDate: shift(-40),
      targetDate: shift(30),
      milestones: [
        { id: "ms-outline", title: "Weekly outline", date: shift(-6), done: true },
        { id: "ms-voice", title: "Sample note", date: shift(3), done: false },
      ],
      createdAt: shift(-40),
    },
    {
      id: "proj-study",
      name: "Systems study",
      description: "Short notes on storage and consensus.",
      color: "#8A9A62",
      icon: "GraduationCap",
      category: "Studies",
      pinned: false,
      startDate: shift(-15),
      targetDate: shift(45),
      milestones: [{ id: "ms-index", title: "Index exercise", date: shift(-4), done: true }],
      createdAt: shift(-15),
    },
  ];

  const tags = [
    { id: "tag-design", name: "Design", color: "#6E9A9B" },
    { id: "tag-writing", name: "Writing", color: "#C4A35A" },
    { id: "tag-study", name: "Study", color: "#8A9A62" },
  ];

  const goals = [
    {
      id: "goal-atlas",
      title: "Ship the Harbor Atlas sample",
      description: "Legend, empty state, and a zoom gesture that does not fight the map.",
      durationDays: 30,
      startDate: shift(-12),
      endDate: shift(18),
      linkedTaskIds: ["t-legend", "t-copy", "t-zoom", "t-tokens", "t-swatch"],
      createdAt: shift(-12),
    },
    {
      id: "goal-study",
      title: "Keep a weekly study rhythm",
      description: "One short systems note and one writing review each week.",
      durationDays: 60,
      startDate: shift(-8),
      endDate: shift(52),
      linkedTaskIds: ["t-review", "t-archive", "t-index"],
      createdAt: shift(-8),
    },
  ];

  const task = (row) => ({
    tagIds: [],
    priority: "med",
    status: "todo",
    createdAt: shift(-6),
    updatedAt: now,
    ...row,
  });

  const tasks = [
    task({
      id: "t-legend",
      title: "Sketch the coastline legend",
      status: "in_progress",
      priority: "high",
      deadline: shift(0, 17),
      projectId: "proj-harbor",
      goalId: "goal-atlas",
      tagIds: ["tag-design"],
    }),
    task({
      id: "t-swatch",
      title: "Pick a sand swatch",
      status: "done",
      priority: "low",
      effort: 25,
      projectId: "proj-harbor",
      goalId: "goal-atlas",
      tagIds: ["tag-design"],
      completedAt: shift(-1, 16),
    }),
    task({
      id: "t-bands",
      title: "Label the depth bands",
      status: "todo",
      priority: "med",
      effort: 40,
      projectId: "proj-harbor",
      tagIds: ["tag-design"],
    }),
    task({
      id: "t-copy",
      title: "Write the empty-state copy",
      status: "todo",
      priority: "med",
      deadline: shift(0, 18),
      projectId: "proj-harbor",
      goalId: "goal-atlas",
      tagIds: ["tag-writing"],
    }),
    task({
      id: "t-zoom",
      title: "Fix the zoom gesture",
      status: "blocked",
      priority: "urgent",
      deadline: shift(-2, 15),
      projectId: "proj-harbor",
      goalId: "goal-atlas",
      tagIds: ["tag-design"],
    }),
    task({
      id: "t-tokens",
      title: "Export the color tokens",
      status: "done",
      priority: "med",
      projectId: "proj-harbor",
      goalId: "goal-atlas",
      tagIds: ["tag-design"],
      completedAt: shift(0, 11),
    }),
    task({
      id: "t-share",
      title: "Draft the share dialog",
      status: "backlog",
      priority: "low",
      deadline: shift(5, 17),
      projectId: "proj-harbor",
      tagIds: ["tag-design"],
    }),
    task({
      id: "t-photos",
      title: "Collect reference photos",
      status: "backlog",
      priority: "low",
      projectId: "proj-harbor",
      tagIds: ["tag-design"],
    }),
    task({
      id: "t-review",
      title: "Outline the weekly review",
      status: "todo",
      priority: "med",
      deadline: shift(2, 16),
      projectId: "proj-notes",
      goalId: "goal-study",
      tagIds: ["tag-writing"],
    }),
    task({
      id: "t-voice",
      title: "Record a sample note",
      status: "in_progress",
      priority: "med",
      deadline: shift(1, 12),
      projectId: "proj-notes",
      tagIds: ["tag-writing"],
    }),
    task({
      id: "t-archive",
      title: "Archive last month's notes",
      status: "done",
      priority: "low",
      projectId: "proj-notes",
      goalId: "goal-study",
      tagIds: ["tag-writing"],
      completedAt: shift(-8, 18),
    }),
    task({
      id: "t-consensus",
      title: "Summarize the consensus notes",
      status: "todo",
      priority: "high",
      deadline: shift(4, 17),
      projectId: "proj-study",
      tagIds: ["tag-study"],
    }),
    task({
      id: "t-index",
      title: "Redo the index exercise",
      status: "done",
      priority: "med",
      projectId: "proj-study",
      goalId: "goal-study",
      tagIds: ["tag-study"],
      completedAt: shift(-4, 15),
    }),
  ];

  const tagged = ["t-legend", "t-copy", "t-zoom", "t-tokens", "t-review", "t-voice", "t-consensus", "t-index"];
  const projectFor = {
    "t-legend": "proj-harbor",
    "t-copy": "proj-harbor",
    "t-zoom": "proj-harbor",
    "t-tokens": "proj-harbor",
    "t-review": "proj-notes",
    "t-voice": "proj-notes",
    "t-consensus": "proj-study",
    "t-index": "proj-study",
  };
  const sessions = [];
  for (let ago = 29; ago >= 0; ago -= 1) {
    if (ago % 5 === 3) continue;
    const minutes = 28 + ((ago * 17) % 48);
    const start = shift(-ago, 9, 10);
    const taskId = tagged[ago % tagged.length];
    sessions.push({
      id: `ses-${ago}`,
      taskId,
      projectId: projectFor[taskId],
      startTime: start,
      endTime: start + minutes * 60 * 1000,
      duration: minutes * 60,
      type: "focus",
    });
  }

  const logs = [
    {
      id: "log-today",
      date: ymd(0),
      content:
        "Walked the sample coastline and rewrote the legend so the depth bands read at a glance. Left the share dialog for later in the week.",
      relatedTaskIds: ["t-legend"],
      mood: 4,
      energy: 3,
      createdAt: shift(0, 18, 10),
    },
    {
      id: "log-prev",
      date: ymd(-1),
      content: "Spent the afternoon on empty-state sentences. The short version is clearer.",
      relatedTaskIds: ["t-copy"],
      mood: 3,
      energy: 4,
      createdAt: shift(-1, 17, 40),
    },
    {
      id: "log-older",
      date: ymd(-3),
      content: "Read the storage notes and wrote down where the index exercise went wrong.",
      relatedTaskIds: ["t-index"],
      mood: 4,
      energy: 3,
      createdAt: shift(-3, 20, 5),
    },
  ];

  const accounts = [
    {
      id: "acct-everyday",
      name: "Everyday",
      type: "bank",
      initialBalance: 1800,
      balance: 1800,
      currency: "USD",
      color: "#6E9A9B",
      createdAt: shift(-60),
    },
    {
      id: "acct-reserve",
      name: "Reserve",
      type: "savings",
      initialBalance: 2400,
      balance: 2400,
      currency: "USD",
      color: "#8A9A62",
      createdAt: shift(-60),
    },
  ];

  const categories = [
    { id: "cat-salary", name: "Salary", type: "income", color: "#8A9A62", createdAt: shift(-60) },
    { id: "cat-rent", name: "Rent", type: "expense", color: "#C47A5A", createdAt: shift(-60) },
    { id: "cat-groceries", name: "Groceries", type: "expense", color: "#C4A35A", createdAt: shift(-60) },
    { id: "cat-transit", name: "Transit", type: "expense", color: "#6E9A9B", createdAt: shift(-60) },
    { id: "cat-studio", name: "Studio", type: "expense", color: "#8A9A62", createdAt: shift(-60) },
  ];

  const transactions = [
    { id: "tx-salary", type: "income", amount: 3200, categoryId: "cat-salary", accountId: "acct-everyday", date: monthStamp(1, 9), note: "Sample salary", createdAt: monthStamp(1, 9) },
    { id: "tx-rent", type: "expense", amount: 1400, categoryId: "cat-rent", accountId: "acct-everyday", date: monthStamp(1, 10), note: "Studio rent", createdAt: monthStamp(1, 10) },
    { id: "tx-groceries", type: "expense", amount: 86, categoryId: "cat-groceries", accountId: "acct-everyday", date: monthStamp(3, 13), note: "Market run", createdAt: monthStamp(3, 13) },
    { id: "tx-transit", type: "expense", amount: 42, categoryId: "cat-transit", accountId: "acct-everyday", date: monthStamp(4, 8), note: "Week of rides", createdAt: monthStamp(4, 8) },
    { id: "tx-studio", type: "expense", amount: 64, categoryId: "cat-studio", accountId: "acct-everyday", date: monthStamp(5, 15), note: "Paper and ink", createdAt: monthStamp(5, 15) },
    { id: "tx-lunch", type: "expense", amount: 18, categoryId: "cat-groceries", accountId: "acct-everyday", date: monthStamp(new Date().getDate(), 12), note: "Lunch", createdAt: shift(0, 12) },
  ];

  const budgets = [
    { id: "bud-rent", categoryId: "cat-rent", limitAmount: 1500, period: "monthly", startDate: monthStamp(1, 0), createdAt: shift(-20) },
    { id: "bud-groceries", categoryId: "cat-groceries", limitAmount: 220, period: "monthly", startDate: monthStamp(1, 0), createdAt: shift(-20) },
  ];

  const savingsGoals = [
    {
      id: "save-kit",
      title: "Field kit fund",
      targetAmount: 2000,
      currentAmount: 800,
      currency: "USD",
      deadline: shift(70),
      color: "#8A9A62",
      createdAt: shift(-30),
    },
  ];

  const concepts = [
    { id: "con-pages", subject: "Databases", topic: "Storage", title: "B-tree pages", phase: 2, clarityRating: 4, canExplainWithoutNotes: true, notes: "Leaves hold the keys. Internal pages only route.", resourceLinks: [], tags: ["storage"], problemIds: [], createdAt: shift(-9), updatedAt: shift(-2) },
    { id: "con-wal", subject: "Databases", topic: "Durability", title: "Write-ahead log", phase: 2, clarityRating: 3, canExplainWithoutNotes: false, notes: "The log lands before the page does.", resourceLinks: [], tags: ["storage"], problemIds: [], createdAt: shift(-7), updatedAt: shift(-1) },
    { id: "con-iso", subject: "Databases", topic: "Transactions", title: "Isolation levels", phase: 1, clarityRating: 2, canExplainWithoutNotes: false, notes: "Read committed is the floor for the sample.", resourceLinks: [], tags: ["transactions"], problemIds: ["prob-lost"], createdAt: shift(-5), updatedAt: shift(-1) },
    { id: "con-sel", subject: "Databases", topic: "Indexes", title: "Index selectivity", phase: 3, clarityRating: 4, canExplainWithoutNotes: true, notes: "A selective index beats a wide scan.", resourceLinks: [], tags: ["indexes"], problemIds: ["prob-range"], createdAt: shift(-4), updatedAt: shift(0) },
  ];

  const insights = [
    {
      id: "ins-today",
      subject: "Databases",
      topic: "Storage",
      keyIdea: "A page is the unit you pay to read.",
      insights: ["Smaller pages help the legend lookup.", "A wide scan still wins when every row matches."],
      mistakes: "I treated the index as free.",
      conceptId: "con-pages",
      tags: ["storage"],
      date: ymd(0),
      reviewCount: 1,
      createdAt: shift(0, 9),
    },
    {
      id: "ins-older",
      subject: "Databases",
      topic: "Indexes",
      keyIdea: "Selectivity decides whether the index is worth opening.",
      insights: ["Count the matches before celebrating the index."],
      mistakes: "I indexed a column that almost never filtered.",
      conceptId: "con-sel",
      problemId: "prob-range",
      tags: ["indexes"],
      date: ymd(-2),
      reviewCount: 1,
      createdAt: shift(-2, 11),
    },
  ];

  const problems = [
    { id: "prob-range", title: "Range scan versus lookup", subject: "Databases", source: "Study notes", difficulty: 2, patternClass: "Index choice", timeToSolve: 25, notes: "The sample query only needed the first page.", tags: ["indexes"], completed: true, completedAt: shift(-2, 12), createdAt: shift(-3) },
    { id: "prob-lost", title: "Lost update", subject: "Databases", source: "Study notes", difficulty: 3, patternClass: "Isolation", notes: "Two writers on the same sample row.", tags: ["transactions"], completed: false, createdAt: shift(-1) },
  ];

  const learningSessions = [];
  for (let ago = 0; ago < 6; ago += 1) {
    learningSessions.push({
      id: `learn-${ago}`,
      subject: ago % 2 === 0 ? "Databases" : "Writing",
      topic: ago % 2 === 0 ? "Storage" : "Sentences",
      date: ymd(-ago),
      duration: 30 + ago * 5,
      completedSteps: ["recall", "learn", "apply", "log"],
      createdAt: shift(-ago, 8),
    });
  }

  const rotation = [
    { id: "rot-0", dayOfWeek: 0, subject: "Maps", topic: "Coastline legend", icon: "🗺️", enabled: true },
    { id: "rot-1", dayOfWeek: 1, subject: "Writing", topic: "Clear sentences", icon: "✍️", enabled: true },
    { id: "rot-2", dayOfWeek: 2, subject: "Systems", topic: "Consensus notes", icon: "🧭", enabled: true },
    { id: "rot-3", dayOfWeek: 3, subject: "Color", topic: "Map palette", icon: "🎨", enabled: true },
    { id: "rot-4", dayOfWeek: 4, subject: "Graphs", topic: "Short exercises", icon: "🧩", enabled: true },
    { id: "rot-5", dayOfWeek: 5, subject: "Notes", topic: "Weekly review", icon: "📝", enabled: true },
    { id: "rot-6", dayOfWeek: 6, subject: "Field", topic: "Sample walk", icon: "🌿", enabled: true },
  ];

  const settings = [
    {
      id: "global",
      locale: "en",
      theme: "forest",
      pomodoroFocus: 25,
      pomodoroBreak: 5,
      pomodoroLongBreak: 15,
      pomodoroLongEvery: 4,
      notificationsEnabled: false,
      workdayStart: 8,
      workdayEnd: 20,
      baseCurrency: "USD",
      usdToLbpRate: 90000,
      financeEnabled: true,
    },
  ];

  return {
    first: { projects, tags, goals, settings, accounts, categories, budgets, savingsGoals, concepts, insights, problems, learningSessions, rotationEntries: rotation },
    second: { tasks, sessions, logs, transactions },
  };
}

async function main() {
  const status = await api("GET", "/api/auth/me");
  if (status.needsSetup) {
    await api("POST", "/api/auth/setup", admin);
  } else {
    await api("POST", "/api/auth/login", { email: admin.email, password: admin.password });
  }

  const people = await api("GET", "/api/admin/people");
  const existing = Array.isArray(people) ? people.find((person) => person.email === nora.email) : null;
  if (!existing) await api("POST", "/api/admin/people", nora);

  jar.clear();
  await api("POST", "/api/auth/login", { email: nora.email, password: nora.password });
  await api("POST", "/api/clear");

  const data = build();
  await api("POST", "/api/import", data.first);
  await api("POST", "/api/import", data.second);

  const tasks = await api("GET", "/api/tasks");
  const projects = await api("GET", "/api/projects");
  console.log(`Seeded ${projects.length} projects and ${tasks.length} tasks for ${nora.email}`);
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
