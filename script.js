const $ = (id) => document.getElementById(id);
const STORAGE_KEY = "classtrack-local-data-v1";
const state = {
  students: [],
  tasks: [],
  goals: [],
  announcements: [],
  attendance: {},
  attendanceByDate: {},
  filter: "all",
  page: "overview"
};

const collections = ["students", "tasks", "goals", "announcements"];
const huntingMetrics = [
  { key: "reviewsChecked", label: "Google reviews checked" },
  { key: "emailsSent", label: "Emails sent" },
  { key: "facebookAccounts", label: "Facebook accounts found" },
  { key: "instagramAccounts", label: "Instagram accounts found" },
  { key: "clientsFound", label: "Clients found" }
];
let storageReady = false;
let modalSubmit = null;
let toastTimer;

function toast(message) {
  const el = $("toast");
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
}

function esc(value = "") {
  return String(value).replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

function todayISO() {
  const d = new Date();
  const offset = d.getTimezoneOffset();
  return new Date(d.getTime() - offset * 60000).toISOString().slice(0, 10);
}

function initials(name = "") {
  return name.trim().split(/\s+/).slice(0, 2)
    .map(x => x[0] || "").join("").toUpperCase() || "?";
}

function studentName(id) {
  return state.students.find(s => s.id === id)?.name || "Unknown student";
}

function tasksFor(id) {
  return state.tasks.filter(t => t.studentId === id);
}

function huntingCount(student, key) {
  const count = Number(student[key]);
  return Number.isSafeInteger(count) && count > 0 ? count : 0;
}

function performanceFor(id) {
  const list = tasksFor(id);
  if (!list.length) return null;

  return Math.round(
    list.filter(t => t.status === "Completed").length / list.length * 100
  );
}

function statusClass(s) {
  return s === "In Progress" ? "InProgress" : s;
}

function dateLabel(date) {
  return new Date(date + "T00:00:00").toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric"
  });
}

function placeLabel(place) {
  const mod100 = place % 100;
  const suffix = mod100 >= 11 && mod100 <= 13
    ? "th"
    : ({ 1: "st", 2: "nd", 3: "rd" }[place % 10] || "th");
  return `${place}${suffix}`;
}

function rankedStudents() {
  return state.students.map(student => {
    const assigned = tasksFor(student.id);
    const completed = assigned.filter(task => task.status === "Completed").length;
    return {
      student,
      completed,
      total: assigned.length,
      performance: performanceFor(student.id)
    };
  }).sort((a, b) => {
    if (a.performance === null) return b.performance === null
      ? a.student.name.localeCompare(b.student.name)
      : 1;
    if (b.performance === null) return -1;
    return b.performance - a.performance ||
      b.completed - a.completed ||
      a.student.name.localeCompare(b.student.name);
  });
}

function renderBarChart(id, entries, emptyMessage, showZeroValues = false) {
  const target = $(id);
  const rows = entries.filter(entry =>
    Number.isFinite(entry.value) && entry.value >= 0
  );

  if (!rows.length || (!showZeroValues && !rows.some(entry => entry.value > 0))) {
    target.innerHTML = `<div class="empty-state">${esc(emptyMessage)}</div>`;
    return;
  }

  const max = Math.max(...rows.map(entry => entry.value), 1);
  target.innerHTML = `
    <div class="bar-chart" role="list">
      ${rows.map(entry => `
        <div class="chart-row" role="listitem">
          <span class="chart-label" title="${esc(entry.label)}">${esc(entry.label)}</span>
          <div class="chart-track" aria-hidden="true">
            <div class="chart-fill" style="width:${Math.min(100, entry.value / max * 100)}%"></div>
          </div>
          <strong class="chart-value">${esc(entry.valueLabel || entry.value.toLocaleString())}</strong>
        </div>
      `).join("")}
    </div>
  `;
}


// LOCAL STORAGE

function loadLocalData() {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) {
    storageReady = true;
    return;
  }

  const saved = JSON.parse(raw);
  collections.forEach(name => {
    if (saved[name] !== undefined && !Array.isArray(saved[name])) {
      throw new Error(`Saved ${name} data is invalid.`);
    }
  });

  if (saved.attendanceByDate !== undefined &&
      (!saved.attendanceByDate || typeof saved.attendanceByDate !== "object" ||
       Array.isArray(saved.attendanceByDate))) {
    throw new Error("Saved attendance data is invalid.");
  }

  collections.forEach(name => {
    state[name] = saved[name] || [];
  });
  state.attendanceByDate = saved.attendanceByDate || {};
  storageReady = true;
}

function persistLocalData() {
  if (!storageReady) {
    throw new Error("Local data could not be loaded. Reload the page before making changes.");
  }

  localStorage.setItem(STORAGE_KEY, JSON.stringify({
    students: state.students,
    tasks: state.tasks,
    goals: state.goals,
    announcements: state.announcements,
    attendanceByDate: state.attendanceByDate
  }));
}

function commitLocalState(changes) {
  if (!storageReady) {
    throw new Error("Local data could not be loaded. Reload the page before making changes.");
  }

  const previous = {};
  Object.keys(changes).forEach(key => {
    previous[key] = state[key];
    state[key] = changes[key];
  });

  try {
    persistLocalData();
  } catch (err) {
    Object.assign(state, previous);
    throw err;
  }

  $("storageStatus").textContent = "Saved in this browser";
  renderAll();
}

function addLocalRecord(collection, data) {
  const id = typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const record = { id, ...data };
  commitLocalState({ [collection]: [...state[collection], record] });
  return record;
}

function updateLocalRecord(collection, id, updates) {
  const records = state[collection];
  if (!records.some(record => record.id === id)) {
    throw new Error("This item no longer exists.");
  }

  commitLocalState({
    [collection]: records.map(record =>
      record.id === id ? { ...record, ...updates } : record
    )
  });
}

function deleteLocalRecord(collection, id) {
  commitLocalState({
    [collection]: state[collection].filter(record => record.id !== id)
  });
}

function loadAttendance() {
  const date = $("attendanceDate").value || todayISO();
  state.attendance = { ...(state.attendanceByDate[date] || {}) };
  renderAttendance();
  renderOverview();
}

function startLocalApp() {
  try {
    loadLocalData();
    loadAttendance();
    showPage("overview");
  } catch (err) {
    storageReady = false;
    $("storageStatus").textContent = "Local storage unavailable";
    renderAll();
    toast("Could not load saved data: " + err.message);
  }
}


// PAGE NAVIGATION

function showPage(page) {
  state.page = page;

  document.querySelectorAll(".page").forEach(p => {
    p.classList.toggle("active", p.id === "page-" + page);
  });

  document.querySelectorAll(".nav-item").forEach(b => {
    b.classList.toggle("active", b.dataset.page === page);
  });

  const titles = {
    overview: ["CLASS OVERVIEW", "Dashboard"],
    students: ["CLASS MEMBERS", "Students"],
    attendance: ["DAILY REGISTER", "Attendance"],
    tasks: ["WORK TRACKER", "Daily tasks"],
    "client-hunting": ["CLIENT OUTREACH", "Client hunting"],
    goals: ["STUDENT DEVELOPMENT", "Personal goals"],
    performance: ["CLASS ANALYTICS", "Performance"],
    announcements: ["CLASS UPDATES", "Announcements"],
    market: ["LOCAL RESEARCH", "Business Finder"]
  };

  if (page === "market") initMarketExplorer();

  $("pageEyebrow").textContent = titles[page][0];
  $("pageTitle").textContent = titles[page][1];

  if (page === "attendance") loadAttendance();
}

$("sideNav").addEventListener("click", e => {
  const b = e.target.closest("[data-page]");
  if (b) showPage(b.dataset.page);
});

document.querySelectorAll("[data-go]").forEach(b => {
  b.addEventListener("click", () => showPage(b.dataset.go));
});

$("todayLabel").textContent = new Date().toLocaleDateString(undefined, {
  weekday: "long",
  day: "numeric",
  month: "long"
});

$("attendanceDate").value = todayISO();
$("attendanceDate").addEventListener("change", loadAttendance);


// DASHBOARD

function renderAll() {
  renderOverview();
  renderStudents();
  renderClientHunting();
  renderAttendance();
  renderTasks();
  renderGoals();
  renderPerformance();
  renderAnnouncements();
}

function renderOverview() {
  const total = state.students.length;

  const present = Object.values(state.attendance)
    .filter(x => x === "Present").length;

  const assigned = state.tasks.length;

  const completed = state.tasks
    .filter(t => t.status === "Completed").length;

  const pct = assigned
    ? Math.round(completed / assigned * 100)
    : 0;

  $("statStudents").textContent = total;
  $("statPresent").textContent = present;
  $("statCompleted").textContent = completed + "/" + assigned;
  $("statPerformance").textContent = pct + "%";

  $("attendanceSub").textContent = total
    ? `${Object.keys(state.attendance).length} of ${total} marked`
    : "No students added";

  $("taskSub").textContent = `${assigned - completed} tasks remaining`;

  $("overviewAttendance").innerHTML = total
    ? state.students.slice(0, 6).map(s => `
      <div class="mini-row">
        <div class="student-mini">
          <div class="student-avatar">${esc(initials(s.name))}</div>
          <div>
            <b>${esc(s.name)}</b>
            <small>${esc(s.note || "Class member")}</small>
          </div>
        </div>
        <span class="status ${esc(state.attendance[s.id] || "Pending")}">
          ${esc(state.attendance[s.id] || "Not marked")}
        </span>
      </div>
    `).join("")
    : `<div class="empty-state">Add students to get started.</div>`;

  $("overviewTasks").innerHTML = assigned
    ? `
      <div class="summary-line">
        <span>Completed</span>
        <b>${completed} / ${assigned}</b>
      </div>
      <div class="progress-track">
        <div class="progress-fill" style="width:${pct}%"></div>
      </div>
      <div class="summary-line">
        <span>Pending / in progress</span>
        <b>${assigned - completed}</b>
      </div>
    `
    : `<div class="empty-state">No tasks added yet.</div>`;

  const top = rankedStudents()
    .filter(entry => entry.performance !== null)
    .slice(0, 5);

  renderBarChart("overviewLeaders", top.map((entry, index) => ({
    label: `${placeLabel(index + 1)} · ${entry.student.name}`,
    value: entry.performance,
    valueLabel: `${entry.performance}%`
  })), "Performance will appear when tasks are assigned.", true);
}


// STUDENTS

function renderStudents() {
  const q = ($("studentSearch").value || "").toLowerCase();

  const list = state.students.filter(s =>
    s.name.toLowerCase().includes(q) ||
    (s.note || "").toLowerCase().includes(q)
  );

  const visibleIds = new Set(list.map(student => student.id));
  renderBarChart("studentPerformanceChart", rankedStudents()
    .filter(entry => visibleIds.has(entry.student.id) && entry.performance !== null)
    .map(entry => ({
      label: entry.student.name,
      value: entry.performance,
      valueLabel: `${entry.performance}%`
    })), "Assign tasks to see student performance.", true);

  $("studentCount").textContent = `${state.students.length} students`;

  $("studentsTable").innerHTML = list.map(s => {
    const tasks = tasksFor(s.id);
    const done = tasks.filter(t => t.status === "Completed").length;
    const p = performanceFor(s.id);

    return `
      <tr>
        <td>
          <div class="table-person">
            <div class="student-avatar">${esc(initials(s.name))}</div>
            <b>${esc(s.name)}</b>
          </div>
        </td>
        <td>${esc(s.note || "—")}</td>
        <td>${done} / ${tasks.length}</td>
        <td>
          ${p === null
            ? '<span class="muted">No tasks yet</span>'
            : `<b>${p}%</b>`}
        </td>
        <td>
          <button class="action-btn" data-edit-student="${s.id}">Edit</button>
          <button class="action-btn danger" data-delete-student="${s.id}">Delete</button>
        </td>
      </tr>
    `;
  }).join("") || `
    <tr>
      <td colspan="5" class="empty-state">
        No students found. Add your first student.
      </td>
    </tr>
  `;
}

function renderClientHunting() {
  $("huntingSummary").innerHTML = huntingMetrics.map(metric => {
    const total = state.students.reduce(
      (sum, student) => sum + huntingCount(student, metric.key),
      0
    );

    return `
      <article class="hunting-stat">
        <span>${esc(metric.label)}</span>
        <strong>${total.toLocaleString()}</strong>
      </article>
    `;
  }).join("");

  renderBarChart("clientHuntingChart", state.students
    .map(student => ({
      label: student.name,
      value: huntingCount(student, "clientsFound")
    }))
    .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label)),
  "Record clients found to compare student progress.");

  $("huntingTable").innerHTML = state.students.map(student => `
    <tr>
      <td><b>${esc(student.name)}</b></td>
      ${huntingMetrics.map(metric => `
        <td>${huntingCount(student, metric.key).toLocaleString()}</td>
      `).join("")}
      <td><button class="action-btn" data-hunting-edit="${student.id}">Update totals</button></td>
    </tr>
  `).join("") || `
    <tr><td colspan="7" class="empty-state">Add students to start tracking client-hunting work.</td></tr>
  `;
}

$("huntingTable").addEventListener("click", e => {
  const button = e.target.closest("[data-hunting-edit]");
  if (!button) return;

  const student = state.students.find(s => s.id === button.dataset.huntingEdit);
  if (student) openStudentModal(student);
});

$("studentSearch").addEventListener("input", renderStudents);

$("studentsTable").addEventListener("click", async e => {
  const edit = e.target.closest("[data-edit-student]");
  const del = e.target.closest("[data-delete-student]");

  if (edit) {
    const s = state.students.find(x => x.id === edit.dataset.editStudent);
    openStudentModal(s);
  }

  if (del) {
    const s = state.students.find(x => x.id === del.dataset.deleteStudent);
    if (!s) return;

    if (confirm(`Delete ${s.name} and all of this student's tasks and goals?`)) {
      try {
        commitLocalState({
          students: state.students.filter(student => student.id !== s.id),
          tasks: state.tasks.filter(task => task.studentId !== s.id),
          goals: state.goals.filter(goal => goal.studentId !== s.id)
        });

        toast("Student and related records deleted.");
      } catch (err) {
        toast("Could not delete student: " + err.message);
      }
    }
  }
});

$("addStudentBtn").addEventListener("click", () => openStudentModal());

function openStudentModal(student = null) {
  openModal(
    student ? "Edit student" : "Add student",
    [
      field("name", "Student name", "text", student?.name || "", true),
      field("note", "Email or note", "text", student?.note || "", false),
      ...huntingMetrics.map(metric =>
        field(metric.key, metric.label, "number", huntingCount(student || {}, metric.key), true)
      )
    ],
    async data => {
      huntingMetrics.forEach(metric => {
        const count = Number(data[metric.key]);
        if (!Number.isSafeInteger(count) || count < 0) {
          throw new Error(`${metric.label} must be a non-negative whole number.`);
        }
        data[metric.key] = count;
      });

      if (student) {
        updateLocalRecord("students", student.id, data);
      } else {
        addLocalRecord("students", {
          ...data,
          createdAt: new Date().toISOString()
        });
      }

      toast(student ? "Student updated." : "Student added.");
    }
  );
}


// FORM FIELD HELPER

function field(name, label, type = "text", value = "", required = false, options = null) {
  let control = options
    ? `
      <select class="field-input" name="${name}" ${required ? "required" : ""}>
        ${options.map(o => `
          <option value="${esc(o)}" ${o === value ? "selected" : ""}>
            ${esc(o)}
          </option>
        `).join("")}
      </select>
    `
    : type === "textarea"
      ? `
        <textarea class="field-input" name="${name}" ${required ? "required" : ""}>${esc(value)}</textarea>
      `
      : `
        <input class="field-input" name="${name}" type="${type}"
          value="${esc(value)}" ${type === "number" ? 'min="0" step="1"' : ""}
          ${required ? "required" : ""} />
      `;

  return `
    <div class="field-group">
      <label>${label}</label>
      ${control}
    </div>
  `;
}

function studentOptions(selected = "") {
  return `
    <option value="">Select student</option>
    ${state.students.map(s => `
      <option value="${s.id}" ${s.id === selected ? "selected" : ""}>
        ${esc(s.name)}
      </option>
    `).join("")}
  `;
}


// ATTENDANCE

function renderAttendance() {
  const statuses = state.students.map(student =>
    state.attendance[student.id] || "Not marked"
  );
  const counts = {
    Present: statuses.filter(status => status === "Present").length,
    Absent: statuses.filter(status => status === "Absent").length,
    Late: statuses.filter(status => status === "Late").length,
    "Not marked": statuses.filter(status => status === "Not marked").length
  };

  $("attendanceSummary").innerHTML = `
    <div class="summary-chip">
      <b>${counts.Present}</b> Present
    </div>
    <div class="summary-chip">
      <b>${counts.Absent}</b> Absent
    </div>
    <div class="summary-chip">
      <b>${counts.Late}</b> Late
    </div>
    <div class="summary-chip">
      <b>${counts["Not marked"]}</b> Not marked
    </div>
  `;
  renderBarChart("attendanceChart", Object.entries(counts).map(([label, value]) => ({
    label,
    value
  })), "Add students to see attendance.");

  $("attendanceTable").innerHTML = state.students.map(s => {
    const status = state.attendance[s.id] || "Not marked";

    return `
      <tr>
        <td>
          <div class="table-person">
            <div class="student-avatar">${esc(initials(s.name))}</div>
            <b>${esc(s.name)}</b>
          </div>
        </td>
        <td>
          <span class="status ${esc(status === "Not marked" ? "Pending" : status)}">
            ${esc(status)}
          </span>
        </td>
        <td>
          <div class="inline-actions">
            <button class="action-btn" data-mark="${s.id}" data-status="Present">Present</button>
            <button class="action-btn" data-mark="${s.id}" data-status="Absent">Absent</button>
            <button class="action-btn" data-mark="${s.id}" data-status="Late">Late</button>
          </div>
        </td>
      </tr>
    `;
  }).join("") || `
    <tr>
      <td colspan="3" class="empty-state">
        Add students before taking attendance.
      </td>
    </tr>
  `;
}

$("attendanceTable").addEventListener("click", e => {
  const b = e.target.closest("[data-mark]");
  if (!b) return;

  state.attendance[b.dataset.mark] = b.dataset.status;

  renderAttendance();
  renderOverview();
});

$("markAllPresentBtn").addEventListener("click", () => {
  if (!state.students.length) return toast("Add students first.");

  state.students.forEach(s => {
    state.attendance[s.id] = "Present";
  });

  renderAttendance();
  renderOverview();
  toast("All students marked present.");
});

$("saveAttendanceBtn").addEventListener("click", async () => {
  const date = $("attendanceDate").value;

  if (!date) return toast("Choose a date first.");

  try {
    commitLocalState({
      attendanceByDate: {
        ...state.attendanceByDate,
        [date]: { ...state.attendance }
      }
    });
    toast("Attendance saved for " + dateLabel(date) + ".");
  } catch (err) {
    toast("Could not save attendance: " + err.message);
  }
});


// DAILY TASKS

$("addTaskBtn").addEventListener("click", () => {
  if (!state.students.length) return toast("Add students first.");

  openModal(
    "Create daily task",
    [
      field("title", "Task title", "text", "", true),
      field("description", "Description", "textarea"),
      `
        <div class="field-group">
          <label>Assign to student</label>
          <select class="field-input" name="studentId" required>
            ${studentOptions()}
          </select>
        </div>
      `,
      field("dueDate", "Due date", "date", todayISO())
    ],
    async d => {
      const s = state.students.find(x => x.id === d.studentId);

      addLocalRecord("tasks", {
        ...d,
        studentName: s?.name || "",
        status: "Pending",
        createdAt: new Date().toISOString()
      });

      toast("Task created.");
    }
  );
});

document.querySelectorAll("[data-filter]").forEach(b => {
  b.addEventListener("click", () => {
    state.filter = b.dataset.filter;

    document.querySelectorAll("[data-filter]").forEach(x => {
      x.classList.toggle("active", x === b);
    });

    renderTasks();
  });
});

function renderTasks() {
  const taskStatuses = ["Completed", "In Progress", "Pending"];
  renderBarChart("taskStatusChart", taskStatuses.map(status => ({
    label: status,
    value: state.tasks.filter(task => task.status === status).length
  })), "Create tasks to see class progress.");

  const list = state.tasks
    .filter(t => state.filter === "all" || t.status === state.filter)
    .sort((a, b) => (a.dueDate || "").localeCompare(b.dueDate || ""));

  $("tasksList").innerHTML = list.map(t => `
    <article class="task-card">
      <div class="card-top">
        <div>
          <h3>${esc(t.title)}</h3>
          <p>${esc(t.description || "No description provided.")}</p>
        </div>
        <span class="status ${statusClass(t.status)}">${esc(t.status)}</span>
      </div>

      <div class="card-meta">
        <span class="meta-pill">♙ ${esc(t.studentName || studentName(t.studentId))}</span>
        <span class="meta-pill">Due: ${t.dueDate ? dateLabel(t.dueDate) : "Not set"}</span>
      </div>

      <div class="card-actions">
        <button class="action-btn" data-task-status="${t.id}" data-next="In Progress">In progress</button>
        <button class="action-btn" data-task-status="${t.id}" data-next="Completed">Complete</button>
        <button class="action-btn danger" data-task-delete="${t.id}">Delete</button>
      </div>
    </article>
  `).join("") || `
    <div class="empty-state">
      No tasks here yet. Create a task to begin tracking class work.
    </div>
  `;
}

$("tasksList").addEventListener("click", async e => {
  const status = e.target.closest("[data-task-status]");
  const del = e.target.closest("[data-task-delete]");

  if (status) {
    try {
      updateLocalRecord("tasks", status.dataset.taskStatus, {
        status: status.dataset.next
      });
      toast("Task updated.");
    } catch (err) {
      toast("Could not update task: " + err.message);
    }
  }

  if (del && confirm("Delete this task?")) {
    try {
      deleteLocalRecord("tasks", del.dataset.taskDelete);
      toast("Task deleted.");
    } catch (err) {
      toast("Could not delete task: " + err.message);
    }
  }
});


// PERSONAL GOALS

$("addGoalBtn").addEventListener("click", () => {
  if (!state.students.length) return toast("Add students first.");

  openModal(
    "Add personal goal",
    [
      `
        <div class="field-group">
          <label>Student</label>
          <select class="field-input" name="studentId" required>
            ${studentOptions()}
          </select>
        </div>
      `,
      field("title", "Goal title", "text", "", true),
      field("description", "What does success look like?", "textarea"),
      field("targetDate", "Target date", "date", todayISO())
    ],
    async d => {
      const s = state.students.find(x => x.id === d.studentId);

      addLocalRecord("goals", {
        ...d,
        studentName: s?.name || "",
        status: "In Progress",
        createdAt: new Date().toISOString()
      });

      toast("Goal added.");
    }
  );
});

function renderGoals() {
  const completed = state.goals.filter(goal => goal.status === "Completed").length;
  const inProgress = state.goals.filter(goal => goal.status !== "Completed").length;
  renderBarChart("goalStatusChart", [
    { label: "In progress", value: inProgress },
    { label: "Completed", value: completed }
  ], "Add goals to see progress.");

  $("goalsList").innerHTML = state.goals.map(g => `
    <article class="goal-card">
      <div class="card-top">
        <div>
          <h3>${esc(g.title)}</h3>
          <p>${esc(g.description || "")}</p>
        </div>
        <span class="status ${statusClass(g.status)}">${esc(g.status)}</span>
      </div>

      <div class="card-meta">
        <span class="meta-pill">♙ ${esc(g.studentName || studentName(g.studentId))}</span>
        <span class="meta-pill">Target: ${g.targetDate ? dateLabel(g.targetDate) : "Not set"}</span>
      </div>

      <div class="card-actions">
        <button class="action-btn" data-goal-done="${g.id}">Mark completed</button>
        <button class="action-btn danger" data-goal-delete="${g.id}">Delete</button>
      </div>
    </article>
  `).join("") || `
    <div class="empty-state">No goals yet. Add a personal goal for a student.</div>
  `;
}

$("goalsList").addEventListener("click", async e => {
  const done = e.target.closest("[data-goal-done]");
  const del = e.target.closest("[data-goal-delete]");

  if (done) {
    try {
      updateLocalRecord("goals", done.dataset.goalDone, {
        status: "Completed"
      });
      toast("Goal completed.");
    } catch (err) {
      toast("Could not update goal: " + err.message);
    }
  }

  if (del && confirm("Delete this goal?")) {
    try {
      deleteLocalRecord("goals", del.dataset.goalDelete);
      toast("Goal deleted.");
    } catch (err) {
      toast("Could not delete goal: " + err.message);
    }
  }
});


// PERFORMANCE

function renderPerformance() {
  const ranked = rankedStudents().filter(entry => entry.performance !== null);
  renderBarChart("performanceList", ranked.map((entry, index) => ({
    label: `${placeLabel(index + 1)} · ${entry.student.name} (${entry.completed}/${entry.total} tasks)`,
    value: entry.performance,
    valueLabel: `${entry.performance}%`
  })), "Assign tasks to students to build the class leaderboard.", true);
  $("unrankedStudents").textContent = state.students
    .filter(student => performanceFor(student.id) === null)
    .map(student => student.name)
    .join(", ");
}


// EXPORT CSV

$("exportBtn").addEventListener("click", () => {
  const rows = [
    ["Student", "Tasks Assigned", "Tasks Completed", "Performance"]
  ];

  state.students.forEach(s => {
    const ts = tasksFor(s.id);
    const done = ts.filter(t => t.status === "Completed").length;
    const p = performanceFor(s.id);

    rows.push([
      s.name,
      ts.length,
      done,
      p === null ? "No tasks" : p + "%"
    ]);
  });

  const csv = rows.map(r =>
    r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(",")
  ).join("\n");

  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([csv], { type: "text/csv" })
  );
  a.download = "classtrack-performance.csv";
  a.click();

  URL.revokeObjectURL(a.href);
});


// ANNOUNCEMENTS

$("addAnnouncementBtn").addEventListener("click", () => {
  openModal(
    "New announcement",
    [
      field("title", "Announcement title", "text", "", true),
      field("body", "Message", "textarea", "", true)
    ],
    async d => {
      addLocalRecord("announcements", {
        ...d,
        createdAt: new Date().toISOString(),
        createdBy: "Local user"
      });

      toast("Announcement published.");
    }
  );
});

function renderAnnouncements() {
  const months = [];
  const now = new Date();
  for (let offset = 5; offset >= 0; offset--) {
    const date = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    months.push({
      key,
      label: date.toLocaleDateString(undefined, { month: "short" })
    });
  }

  renderBarChart("announcementChart", months.map(month => ({
    label: month.label,
    value: state.announcements.filter(item =>
      (item.createdAt || "").slice(0, 7) === month.key
    ).length
  })), "Post an announcement to see activity.");

  $("announcementsList").innerHTML = [...state.announcements]
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
    .map(a => `
      <article class="announcement-card">
        <div class="card-top">
          <h3>${esc(a.title)}</h3>
          <button class="action-btn danger" data-ann-delete="${a.id}">Delete</button>
        </div>
        <p>${esc(a.body)}</p>
        <span class="muted">Posted by ${esc(a.createdBy || "Admin")}</span>
      </article>
    `).join("") || `
      <div class="empty-state">No announcements yet.</div>
    `;
}

$("announcementsList").addEventListener("click", async e => {
  const b = e.target.closest("[data-ann-delete]");

  if (b && confirm("Delete this announcement?")) {
    try {
      deleteLocalRecord("announcements", b.dataset.annDelete);
      toast("Announcement deleted.");
    } catch (err) {
      toast("Could not delete announcement: " + err.message);
    }
  }
});


// MODAL SYSTEM

function openModal(title, fields, onSubmit) {
  $("modalTitle").textContent = title;
  $("modalFields").innerHTML = fields.join("");
  modalSubmit = onSubmit;
  $("modalBackdrop").classList.remove("hidden");
}

function closeModal() {
  $("modalBackdrop").classList.add("hidden");
  $("modalForm").reset();
  modalSubmit = null;
}

$("closeModal").addEventListener("click", closeModal);
$("cancelModal").addEventListener("click", closeModal);

$("modalBackdrop").addEventListener("click", e => {
  if (e.target === $("modalBackdrop")) closeModal();
});

$("modalForm").addEventListener("submit", async e => {
  e.preventDefault();
  if (!modalSubmit) return;

  const data = Object.fromEntries(
    new FormData(e.currentTarget).entries()
  );

  try {
    await modalSubmit(data);
    closeModal();
  } catch (err) {
    toast("Could not save: " + err.message);
  }
});


// LOCAL BUSINESS FINDER

const GEO_API = "https://geodb-free-service.wirefreethought.com/v1/geo";

const marketState = {
  countries: [],
  regions: [],
  cities: [],
  selectedCity: null,
  initialized: false,
  map: null,
  marker: null,
  regionRequest: 0,
  searchRequest: 0,
  businessRequest: 0,
  businessController: null
};
const OVERPASS_API = "https://overpass-api.de/api/interpreter";

function businessCategory(tags) {
  const shop = tags.shop || "";
  const amenity = tags.amenity || "";
  const office = tags.office || "";
  const craft = tags.craft || "";
  const tourism = tags.tourism || "";

  if (["restaurant", "cafe", "fast_food", "food_court", "bar", "pub"].includes(amenity)) {
    return "Restaurants & cafes";
  }
  if (["pharmacy", "optician", "hearing_aids"].includes(shop) ||
      ["pharmacy", "doctors", "dentist", "clinic", "hospital"].includes(amenity)) {
    return "Healthcare";
  }
  if (["car", "car_repair", "car_parts", "tyres", "fuel"].includes(shop) ||
      ["fuel", "car_rental"].includes(amenity) || craft === "car_repair") {
    return "Automotive services";
  }
  if (["beauty", "hairdresser", "cosmetics", "massage"].includes(shop)) {
    return "Beauty & personal care";
  }
  if (["bank", "atm"].includes(amenity) || office === "financial") {
    return "Financial services";
  }
  if (["hotel", "motel", "guest_house", "hostel"].includes(tourism)) {
    return "Hotels & hospitality";
  }
  if (office || craft) {
    return "Professional & trade services";
  }
  if (shop) {
    return "Retail & shopping";
  }

  return null;
}

async function geoFetch(path) {
  const response = await fetch(`${GEO_API}${path}`);

  if (!response.ok) {
    throw new Error(`Geographic service returned ${response.status}`);
  }

  return response.json();
}

function initMarketExplorer() {
  if (marketState.initialized) return;

  marketState.initialized = true;
  initMarketMap();
  loadMarketCountries();
}

function initMarketMap() {
  if (marketState.map) return;
  if (typeof L === "undefined") {
    $("marketMap").innerHTML =
      '<div class="empty-state">Map library unavailable. City and business results can still load.</div>';
    return;
  }

  marketState.map = L.map("marketMap", {
    scrollWheelZoom: false
  }).setView([20, 0], 2);

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(marketState.map);
  setTimeout(() => marketState.map.invalidateSize(), 100);
}

function updateMarketMap(city) {
  if (!marketState.map || typeof L === "undefined") return;

  const latitude = Number(city.latitude);
  const longitude = Number(city.longitude);

  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    $("marketSelectedCity").textContent =
      `${city.name} · Map coordinates unavailable`;
    return;
  }

  if (marketState.marker) marketState.map.removeLayer(marketState.marker);

  marketState.marker = L.marker([latitude, longitude]).addTo(marketState.map);
  marketState.map.setView([latitude, longitude], 11);
  marketState.marker.bindPopup(`<b>${esc(city.name)}</b>`).openPopup();
}

async function loadMarketCountries() {
  const select = $("marketCountry");

  try {
    const data = await geoFetch("/countries?limit=300&sort=name");

    marketState.countries = data.data || [];

    select.innerHTML = `
      <option value="">Select a country</option>
      ${marketState.countries
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(c => `
          <option value="${esc(c.code)}">${esc(c.name)}</option>
        `).join("")}
    `;

    $("marketResultHint").textContent = "Select a country to load regions and cities.";

  } catch (err) {
    marketState.initialized = false;
    select.innerHTML = '<option value="">Country list unavailable</option>';

    $("marketResultHint").textContent =
      "Could not load the geographic service. Check your internet connection and retry.";

    toast("Business Finder could not load countries. " + err.message);
  }
}


// COUNTRY CHANGE

$("marketCountry").addEventListener("change", async e => {
  const code = e.target.value;
  const requestId = ++marketState.regionRequest;
  marketState.searchRequest++;
  marketState.businessRequest++;
  if (marketState.businessController) marketState.businessController.abort();

  const regionSelect = $("marketRegion");
  const cityInput = $("marketCitySearch");

  regionSelect.disabled = !code;
  cityInput.disabled = !code;
  $("marketSearchBtn").disabled = !code;
  cityInput.value = "";

  regionSelect.innerHTML =
    '<option value="">All regions / states</option>';

  marketState.regions = [];
  marketState.cities = [];
  marketState.selectedCity = null;
  if (marketState.marker && marketState.map) {
    marketState.map.removeLayer(marketState.marker);
    marketState.marker = null;
  }

  renderMarketSectors(null);

  if (!code) {
    $("marketResultHint").textContent = "Choose a country to begin.";
    $("marketCities").innerHTML =
      '<div class="empty-state">Choose a country to load cities.</div>';
    return;
  }

  $("marketCities").innerHTML =
    '<div class="empty-state">Loading regions...</div>';

  try {
    const data = await geoFetch(
      `/countries/${encodeURIComponent(code)}/regions?limit=500&sort=name`
    );
    if (requestId !== marketState.regionRequest ||
        code !== $("marketCountry").value) return;

    marketState.regions = data.data || [];

    regionSelect.innerHTML = `
      <option value="">All regions / states</option>
      ${marketState.regions.map(r => `
        <option value="${esc(r.isoCode || r.fipsCode || r.name)}">
          ${esc(r.name)}
        </option>
      `).join("")}
    `;

    $("marketResultHint").textContent =
      `${marketState.regions.length} regions loaded. Search for a city or browse the country.`;

    await searchMarketCities();

  } catch (err) {
    if (requestId !== marketState.regionRequest) return;
    $("marketCities").innerHTML =
      '<div class="empty-state">Region lookup failed. You can still try searching a city.</div>';

    toast("Could not load regions: " + err.message);
  }
});

$("marketRegion").addEventListener("change", searchMarketCities);
$("marketSearchBtn").addEventListener("click", searchMarketCities);

$("marketCitySearch").addEventListener("keydown", e => {
  if (e.key === "Enter") searchMarketCities();
});

// SEARCH CITIES

async function searchMarketCities() {
  const country = $("marketCountry").value;
  if (!country) return;

  const requestId = ++marketState.searchRequest;
  const region = $("marketRegion").value;
  const query = $("marketCitySearch").value.trim();
  marketState.selectedCity = null;
  marketState.businessRequest++;
  if (marketState.businessController) marketState.businessController.abort();
  if (marketState.marker && marketState.map) {
    marketState.map.removeLayer(marketState.marker);
    marketState.marker = null;
  }
  renderMarketSectors(null);

  $("marketCities").innerHTML =
    '<div class="empty-state">Searching cities...</div>';

  try {
    let path;

    if (region) {
      const r = marketState.regions.find(x =>
        (x.isoCode || x.fipsCode || x.name) === region
      );

      const regionCode = r?.isoCode || r?.fipsCode;

      path = regionCode
        ? `/countries/${encodeURIComponent(country)}/regions/${encodeURIComponent(regionCode)}/cities?limit=100&sort=-population`
        : `/countries/${encodeURIComponent(country)}/cities?limit=100&sort=-population`;

    } else {
      path = `/countries/${encodeURIComponent(country)}/cities?limit=100&sort=-population`;
    }

    if (query) {
      path += `${path.includes("?") ? "&" : "?"}namePrefix=${encodeURIComponent(query)}`;
    }

    const data = await geoFetch(path);
    if (requestId !== marketState.searchRequest ||
        country !== $("marketCountry").value ||
        region !== $("marketRegion").value ||
        query !== $("marketCitySearch").value.trim()) return;

    marketState.cities = data.data || [];

    renderMarketCityList();

    $("marketResultHint").textContent =
      `Showing ${marketState.cities.length} matching places. Search by city name to narrow results.`;

  } catch (err) {
    if (requestId !== marketState.searchRequest) return;
    $("marketCities").innerHTML =
      '<div class="empty-state">City lookup failed. Try another search or retry in a moment.</div>';

    $("marketResultHint").textContent =
      "The geographic data provider may be rate-limiting requests.";
    toast("Could not load cities: " + err.message);
  }
}


// DISPLAY CITIES

function renderMarketCityList() {
  $("marketCities").innerHTML = marketState.cities.map(c => `
    <button class="market-city" data-market-city="${esc(c.id)}">
      <span>
        <b>${esc(c.name)}</b>
        <small>
          ${esc(c.region || c.regionCode || "Region not supplied")}
          ·
          ${c.population
            ? Number(c.population).toLocaleString() + " residents"
            : "Population unavailable"}
        </small>
      </span>

      <span class="sector-tag">See local listings</span>
    </button>
  `).join("") || `
    <div class="empty-state">
      No cities found. Try a different spelling or search by a shorter city name.
    </div>
  `;
}


// CITY SELECTION

$("marketCities").addEventListener("click", e => {
  const b = e.target.closest("[data-market-city]");
  if (!b) return;

  const city = marketState.cities.find(
    c => String(c.id) === b.dataset.marketCity
  );

  if (!city) return;

  marketState.selectedCity = city;

  document.querySelectorAll(".market-city").forEach(x => {
    x.classList.toggle("selected", x === b);
  });

  updateMarketMap(city);
  renderMarketSectors(city);
  loadMarketBusinessInsights(city);
});


// CITY BUSINESS INSIGHTS

function renderMarketSectors(city, categories = []) {
  if (!city) {
    marketState.businessRequest++;
    if (marketState.businessController) marketState.businessController.abort();
    $("marketSelectedCity").textContent =
      "Select a city to view nearby businesses.";
    $("marketBusinessChart").innerHTML =
      '<div class="empty-state">Select a city to load mapped business data.</div>';
    $("marketSectors").innerHTML =
      '<div class="empty-state">Nearby business examples will appear here.</div>';
    return;
  }

  const country = $("marketCountry").selectedOptions[0]?.textContent ||
    $("marketCountry").value;
  $("marketSelectedCity").textContent =
    `${city.name}${city.region ? ", " + city.region : ""} · ${country}`;

  renderBarChart("marketBusinessChart", categories.slice(0, 8).map(item => ({
    label: item.label,
    value: item.count,
    valueLabel: `${item.count} listings`
  })), "No mapped business categories found for this area.");

  $("marketSectors").innerHTML = categories.slice(0, 8).map(item => `
    <div class="sector-item">
      <div class="card-top">
        <b>${esc(item.label)}</b>
        <span class="sector-tag">${item.count} mapped</span>
      </div>
      <p>${item.examples.length
        ? `Examples: ${item.examples.map(esc).join(", ")}`
        : "No named examples were returned by the map data."}</p>
    </div>
  `).join("") || `
    <div class="empty-state">No named businesses found nearby. Try another city or check the map data coverage.</div>
  `;
}

async function loadMarketBusinessInsights(city) {
  const requestId = ++marketState.businessRequest;
  if (marketState.businessController) marketState.businessController.abort();

  const latitude = Number(city.latitude);
  const longitude = Number(city.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    $("marketBusinessChart").innerHTML =
      '<div class="empty-state">This city has no coordinates, so nearby businesses cannot be searched.</div>';
    $("marketSectors").innerHTML =
      '<div class="empty-state">Business examples are unavailable for this location.</div>';
    return;
  }

  const radius = 6000;
  const query = `
    [out:json][timeout:25];
    (
      nwr(around:${radius},${latitude},${longitude})["shop"]["name"];
      nwr(around:${radius},${latitude},${longitude})["amenity"~"restaurant|cafe|fast_food|food_court|bar|pub|pharmacy|doctors|dentist|clinic|hospital|fuel|car_rental|bank|atm"]["name"];
      nwr(around:${radius},${latitude},${longitude})["office"]["name"];
      nwr(around:${radius},${latitude},${longitude})["craft"]["name"];
      nwr(around:${radius},${latitude},${longitude})["tourism"~"hotel|motel|guest_house|hostel"]["name"];
    );
    out center tags;
  `;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  marketState.businessController = controller;
  $("marketBusinessChart").innerHTML =
    '<div class="empty-state">Loading nearby business listings...</div>';
  $("marketSectors").innerHTML =
    '<div class="empty-state">Searching OpenStreetMap data...</div>';

  try {
    const response = await fetch(OVERPASS_API, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
      body: new URLSearchParams({ data: query }),
      signal: controller.signal
    });

    if (!response.ok) {
      throw new Error(`OpenStreetMap service returned ${response.status}`);
    }

    const data = await response.json();
    if (requestId !== marketState.businessRequest ||
        marketState.selectedCity?.id !== city.id) return;

    const groups = new Map();
    const seen = new Set();
    (data.elements || []).forEach(element => {
      const key = `${element.type}:${element.id}`;
      if (seen.has(key)) return;
      seen.add(key);

      const category = businessCategory(element.tags || {});
      if (!category) return;

      if (!groups.has(category)) {
        groups.set(category, { label: category, count: 0, examples: [] });
      }

      const group = groups.get(category);
      group.count++;
      const name = element.tags && element.tags.name;
      if (name && !group.examples.includes(name) && group.examples.length < 3) {
        group.examples.push(name);
      }
    });

    const categories = [...groups.values()]
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    renderMarketSectors(city, categories);
  } catch (err) {
    if (requestId !== marketState.businessRequest) return;
    $("marketBusinessChart").innerHTML =
      '<div class="empty-state">Nearby business data could not be loaded.</div>';
    $("marketSectors").innerHTML =
      '<div class="empty-state">Check your internet connection and try selecting the city again.</div>';
    toast("Could not load nearby businesses: " + err.message);
  } finally {
    clearTimeout(timeout);
    if (requestId === marketState.businessRequest) {
      marketState.businessController = null;
    }
  }
}

startLocalApp();