const $ = (id) => document.getElementById(id);
const categories = { focus: "Deep work", meetings: "Meetings", personal: "Personal", break: "Break" };
const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "short", day: "numeric" });
const fullDayFormat = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "short", day: "numeric", year: "numeric" });
const shortDayFormat = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", timeZone: "UTC" });

function dayKey(date = new Date()) {
  return [
    String(date.getFullYear()).padStart(4, "0"),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function fromKey(key) {
  return new Date(key + "T12:00:00");
}

function shiftDay(key, offset) {
  const date = fromKey(key);
  date.setDate(date.getDate() + offset);
  return dayKey(date);
}

function minutes(time) {
  const [hours, mins] = time.split(":").map(Number);
  return hours * 60 + mins;
}

function timeLabel(time) {
  return timeFormat.format(new Date(minutes(time) * 60_000));
}

function timeInput(total) {
  return [Math.floor(total / 60), total % 60].map((part) => String(part).padStart(2, "0")).join(":");
}

function durationLabel(total) {
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  if (!hours) return mins + "m";
  return mins ? `${hours}h ${mins}m` : hours + "h";
}

function element(tag, className, label) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (label !== undefined) node.textContent = label;
  return node;
}

function icon(name, extraClass = "") {
  const node = element("span", ("symbol " + extraClass).trim(), name);
  node.setAttribute("aria-hidden", "true");
  return node;
}

function button(className, label, action) {
  const node = element("button", className, label);
  node.type = "button";
  node.addEventListener("click", action);
  return node;
}

function emptyState(container, glyph, title, message, actionButton, extraClass = "") {
  const box = element("div", ("empty " + extraClass).trim());
  box.append(icon(glyph, "empty-icon"), element("strong", "", title), element("span", "", message));
  if (actionButton) box.append(actionButton);
  container.replaceChildren(box);
}

let today = dayKey();
let activeDay = today;
let snapshot = null;
let lastFocusCount = null;
let requestNumber = 0;
let loading = true;
let hasLoaded = false;
let saving = false;
let viewError = false;
let filter = "all";

async function api(day, action) {
  const options = action ? {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(action),
  } : {};
  const response = await fetch(`/api/planner?day=${encodeURIComponent(day)}`, options);
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) {
    const error = new Error(payload?.error || "Couldn’t connect to Focus Desk. Please try again.");
    error.status = response.status;
    throw error;
  }
  return payload;
}

function updateControls() {
  document.querySelectorAll("[data-write]").forEach((control) => {
    control.disabled = loading || saving || !snapshot;
  });
  const atFirstDay = activeDay <= "1900-01-01";
  const atLastDay = activeDay >= "9999-12-31";
  const navigationLocked = saving || (loading && !hasLoaded);
  $("day-prev").disabled = navigationLocked || atFirstDay;
  $("day-next").disabled = navigationLocked || atLastDay;
  $("day-today").disabled = navigationLocked || activeDay === today;
  $("load-retry").disabled = loading || saving;
  $("week").querySelectorAll("button").forEach((control) => {
    control.disabled = navigationLocked || control.dataset.day.length !== 10 ||
      control.dataset.day < "1900-01-01" || control.dataset.day > "9999-12-31";
  });
}

function showBanner(message = "", retry = false) {
  $("load-error").hidden = !message;
  $("load-error-text").textContent = message;
  $("load-retry").hidden = !retry;
}

function drawCalendar() {
  $("today-label").dateTime = today;
  $("today-label").textContent = dayFormat.format(fromKey(today));
  const date = fromKey(activeDay);
  const label = (date.getFullYear() === fromKey(today).getFullYear() ? dayFormat : fullDayFormat).format(date);
  $("day-label").textContent = activeDay === today ? `Today · ${label}` : label;
  const daysSinceMonday = (date.getDay() + 6) % 7;
  const nodes = Array.from({ length: 7 }, (_, index) => {
    const cellDate = new Date(date);
    cellDate.setDate(cellDate.getDate() + index - daysSinceMonday);
    const key = dayKey(cellDate);
    const node = button("", "", () => {
      if (key !== activeDay) void loadDay(key, true);
    });
    node.dataset.day = key;
    node.setAttribute("aria-label", fullDayFormat.format(cellDate));
    node.setAttribute("aria-pressed", String(key === activeDay));
    if (key === today) node.setAttribute("aria-current", "date");
    node.append(element("span", "", shortDayFormat.format(cellDate)), element("strong", "", cellDate.getDate()));
    return node;
  });
  $("week").replaceChildren(...nodes);
}

function drawStats() {
  const ids = ["stat-time", "stat-tasks", "stat-sessions", "stat-progress", "completion-label"];
  if (!snapshot) {
    ids.forEach((id) => { $(id).textContent = "—"; });
    $("completion").value = 0;
    $("breakdown").replaceChildren();
    return;
  }

  const { blocks, tasks } = snapshot.plan;
  const total = blocks.reduce((sum, block) => sum + minutes(block.end) - minutes(block.start), 0);
  const done = tasks.filter((task) => task.done).length;
  const percent = tasks.length ? Math.round(done * 100 / tasks.length) : 0;
  const values = [durationLabel(total), `${done}/${tasks.length}`, snapshot.sessions, percent + "%", percent + "%"];
  ids.forEach((id, index) => { $(id).textContent = values[index]; });
  $("completion").value = percent;

  if (!blocks.length) {
    $("breakdown").replaceChildren(element("p", "breakdown-empty", "Add a time block to see time by category."));
    return;
  }

  const totals = new Map();
  blocks.forEach((block) => {
    const duration = minutes(block.end) - minutes(block.start);
    totals.set(block.category, (totals.get(block.category) ?? 0) + duration);
  });
  const rows = [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([category, duration]) => {
    const row = element("div", "breakdown-row");
    row.dataset.category = category;
    const label = categories[category];
    const progress = element("progress");
    progress.max = total;
    progress.value = duration;
    progress.setAttribute("aria-label", `${label}: ${durationLabel(duration)} out of ${durationLabel(total)}`);
    row.append(element("span", "", label), progress, element("span", "", durationLabel(duration)));
    return row;
  });
  $("breakdown").replaceChildren(...rows);
}

function unavailable(container, noun) {
  if (viewError) {
    emptyState(container, "cloud_off", `${noun} unavailable`, "Retry loading the planner above.");
  } else {
    container.replaceChildren(element("div", "skeleton"), element("p", "sr-only", `Loading ${noun.toLowerCase()}`));
  }
}

function editButton(label, action) {
  const control = button("icon-button row-edit", "", action);
  control.setAttribute("aria-label", label);
  control.title = label;
  control.setAttribute("data-write", "");
  control.append(icon("edit"));
  return control;
}

function drawBlocks() {
  const container = $("blocks");
  container.setAttribute("aria-busy", String(loading));
  if (!snapshot) {
    unavailable(container, "Schedule");
    return;
  }

  const { blocks, tasks } = snapshot.plan;
  if (!blocks.length) {
    let action = null;
    if (!tasks.length) {
      action = button("text-button", "Try an example day", async () => {
        try {
          await mutate({ action: "sample" });
          $("schedule-title").scrollIntoView({ block: "nearest" });
          document.querySelector(".schedule [data-add-block]")?.focus({ preventScroll: true });
        } catch (error) {
          if (!viewError) showBanner(error.message);
        }
      });
      action.setAttribute("data-write", "");
    }
    emptyState(container, "calendar_add_on", "Your schedule is clear", "Add a block to reserve time for something important.", action);
    return;
  }

  const list = element("ul", "block-list");
  blocks.forEach((block) => {
    const row = element("li", "block-row");
    const time = element("div", "block-time");
    const start = element("strong", "", timeLabel(block.start));
    const end = element("span", "", "to " + timeLabel(block.end));
    time.append(start, end);

    const content = element("div", "block-item");
    content.dataset.category = block.category;
    const details = element("div");
    const category = categories[block.category];
    const duration = durationLabel(minutes(block.end) - minutes(block.start));
    details.append(element("strong", "", block.name), element("small", "", `${category} · ${duration}`));
    const edit = editButton("Edit block " + block.name, () => openEntry("block", block));
    edit.id = "edit-block-" + block.id;
    content.append(details, edit);
    row.append(time, content);
    list.append(row);
  });
  container.replaceChildren(list);
}

function drawTasks() {
  const container = $("task-items");
  container.setAttribute("aria-busy", String(loading));
  if (!snapshot) {
    unavailable(container, "Tasks");
    return;
  }

  const { tasks } = snapshot.plan;
  const visible = tasks.filter((task) => filter === "all" || task.done === (filter === "done"));
  if (!visible.length) {
    const message = !tasks.length ? "Add a task to get started." : "Choose another filter to see more tasks.";
    const title = filter === "done" ? "No completed tasks" : filter === "pending" ? "No tasks to do" : "Nothing on your list yet";
    emptyState(container, "checklist", title, message, null, "task-empty");
    return;
  }

  const list = element("ul", "task-list");
  visible.forEach((task) => {
    const row = element("li", task.done ? "task-row done" : "task-row");
    const check = element("input", "task-check");
    check.type = "checkbox";
    check.checked = task.done;
    check.id = "task-" + task.id;
    check.setAttribute("data-write", "");
    check.addEventListener("change", async () => {
      try {
        await mutate({ action: "check-task", id: task.id, done: check.checked });
      } catch (error) {
        check.checked = task.done;
        if (!viewError) showBanner(error.message);
      }
      const next = $(check.id) ?? document.querySelector("[data-filter][aria-pressed='true']");
      next?.focus();
    });
    const title = element("label", "task-title", task.name);
    title.htmlFor = check.id;
    const priority = element("span", "priority priority-" + task.priority.toLowerCase(), task.priority);
    const edit = editButton("Edit task " + task.name, () => openEntry("task", task));
    edit.id = "edit-task-" + task.id;
    row.append(check, title, priority, edit);
    list.append(row);
  });
  container.replaceChildren(list);
}

function renderPlan() {
  drawStats();
  drawBlocks();
  drawTasks();
  updateControls();
}

async function loadDay(day, focusWeek = false) {
  const request = ++requestNumber;
  activeDay = day;
  snapshot = null;
  viewError = false;
  loading = true;
  showBanner();
  $("save-status").textContent = "Loading your planner…";
  drawCalendar();
  renderPlan();
  if (focusWeek) $("week").querySelector("[aria-pressed='true']")?.focus({ preventScroll: true });

  try {
    const result = await api(day);
    if (request !== requestNumber) return;
    hasLoaded = true;
    if (lastFocusCount?.day === day) {
      result.sessions = Math.max(result.sessions, lastFocusCount.sessions);
    }
    snapshot = result;
    $("save-status").textContent = "Changes are saved automatically.";
  } catch (error) {
    if (request !== requestNumber) return;
    viewError = true;
    showBanner(error.message, true);
    $("save-status").textContent = "Planner disconnected.";
  } finally {
    if (request === requestNumber) {
      loading = false;
      renderPlan();
    }
  }
}

async function mutate(action) {
  if (!snapshot || saving || loading) throw new Error("Give the planner a moment to catch up.");
  const day = activeDay;
  saving = true;
  showBanner();
  updateControls();
  $("save-status").textContent = "Saving…";
  try {
    const result = await api(day, { ...action, revision: snapshot.revision });
    snapshot = { ...snapshot, ...result };
    $("save-status").textContent = "Changes saved.";
  } catch (error) {
    if (error.status === 409) await loadDay(day);
    if (!viewError) $("save-status").textContent = "Change could not be saved.";
    throw error;
  } finally {
    saving = false;
    renderPlan();
  }
}

$("day-prev").addEventListener("click", () => void loadDay(shiftDay(activeDay, -1)));
$("day-next").addEventListener("click", () => void loadDay(shiftDay(activeDay, 1)));
$("day-today").addEventListener("click", () => void loadDay(today));
$("load-retry").addEventListener("click", () => void loadDay(activeDay));

document.querySelectorAll("[data-filter]").forEach((control) => {
  control.addEventListener("click", () => {
    filter = control.dataset.filter;
    document.querySelectorAll("[data-filter]").forEach((candidate) => {
      candidate.setAttribute("aria-pressed", String(candidate === control));
    });
    drawTasks();
    updateControls();
  });
});

const entryDialog = $("entry-dialog");
const entryForm = $("entry-form");
let entryType = "block";
let entryId = null;
let launchingControl = null;

function defaultBlockTime() {
  const ranges = snapshot?.plan.blocks ?? [];
  let start = 9 * 60;
  for (const block of ranges) {
    if (minutes(block.end) <= start) continue;
    if (minutes(block.start) >= start + 30) break;
    start = minutes(block.end);
  }
  return start <= 23 * 60 + 29 ? [timeInput(start), timeInput(start + 30)] : ["09:00", "09:30"];
}

function openEntry(type, entry = null) {
  if (!snapshot || saving || loading) return;
  launchingControl = document.activeElement;
  entryType = type;
  entryId = entry?.id ?? null;
  const isBlock = type === "block";
  entryForm.reset();
  $("entry-title").textContent = `${entry ? "Edit" : "New"} ${isBlock ? "time block" : "task"}`;
  $("entry-day").textContent = fullDayFormat.format(fromKey(activeDay));
  $("entry-name-label").textContent = isBlock ? "Block title" : "Task name";
  $("entry-name").value = entry?.name ?? "";
  $("entry-name").maxLength = isBlock ? 70 : 100;
  $("entry-name").placeholder = isBlock ? "e.g. Write project outline" : "e.g. Send meeting notes";
  $("entry-block-fields").hidden = !isBlock;
  $("entry-block-fields").disabled = !isBlock;
  $("entry-task-fields").hidden = isBlock;
  $("entry-priority").disabled = isBlock;
  $("entry-save").textContent = isBlock ? "Save block" : "Save task";
  $("entry-delete").hidden = !entry;
  $("entry-error").hidden = true;
  if (isBlock) {
    const [start, end] = defaultBlockTime();
    $("entry-start").value = entry?.start ?? start;
    $("entry-end").value = entry?.end ?? end;
    $("entry-category").value = entry?.category ?? "focus";
  } else {
    $("entry-priority").value = entry?.priority ?? "Normal";
  }
  entryDialog.showModal();
  $("entry-name").focus();
}

async function submitEntry(action) {
  $("entry-error").hidden = true;
  const controls = [...entryDialog.querySelectorAll("button")];
  controls.forEach((control) => { control.disabled = true; });
  try {
    await mutate({ ...action, id: entryId });
    entryDialog.close();
  } catch (error) {
    $("entry-error").textContent = error.message;
    $("entry-error").hidden = false;
    $("entry-name").focus();
  } finally {
    controls.forEach((control) => { control.disabled = false; });
  }
}

document.querySelectorAll("[data-add-block]").forEach((control) => {
  control.addEventListener("click", () => openEntry("block"));
});
$("add-task").addEventListener("click", () => openEntry("task"));
entryForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (saving) return;
  const fields = Object.fromEntries(new FormData(entryForm));
  void submitEntry({ action: "save-" + entryType, ...fields });
});
$("entry-delete").addEventListener("click", () => void submitEntry({ action: "delete-" + entryType }));
entryDialog.addEventListener("cancel", (event) => {
  if (saving) event.preventDefault();
});
entryDialog.addEventListener("close", () => {
  const replacement = launchingControl?.id ? $(launchingControl.id) : null;
  const fallback = entryType === "block" ? document.querySelector(".schedule [data-add-block]") : $("add-task");
  const target = launchingControl?.isConnected ? launchingControl : replacement ?? fallback;
  target?.focus();
});
document.querySelectorAll("[data-close-dialog]").forEach((control) => {
  control.addEventListener("click", () => control.closest("dialog").close());
});

const modeLabels = { focus: "Focus session", short: "Short break", long: "Long break" };
let durations = { focus: 25, short: 5, long: 15 };
let mode = "focus";
let remaining = durations.focus * 60_000;
let deadline = null;
let interval = null;
let timerState = "ready";
let pendingSession = null;
let savingSession = false;

function drawTimer() {
  const total = durations[mode] * 60_000;
  const seconds = Math.ceil(remaining / 1000);
  const display = [Math.floor(seconds / 60), seconds % 60].map((part) => String(part).padStart(2, "0")).join(":");
  if ($("clock").textContent !== display) $("clock").textContent = display;
  $("timer-ring").style.setProperty("--remaining", `${remaining / total * 360}deg`);
  $("timer-mode-label").textContent = modeLabels[mode].toUpperCase();
  $("timer-start-text").textContent = {
    ready: mode === "focus" ? "Start focus" : "Start break",
    running: "Pause",
    paused: "Resume",
    complete: "Start again",
  }[timerState];
  $("timer-start").firstElementChild.textContent = deadline === null ? "play_arrow" : "pause";
  $("timer-start").disabled = Boolean(pendingSession);
  $("timer-recovery").hidden = !pendingSession || savingSession;
  $("timer-settings").disabled = timerState === "running" || timerState === "paused" || Boolean(pendingSession);
  $("timer-reset").disabled = Boolean(pendingSession);
  document.querySelectorAll("[data-mode]").forEach((control) => {
    control.setAttribute("aria-pressed", String(control.dataset.mode === mode));
    control.disabled = Boolean(pendingSession);
  });
}

function stopTimer() {
  clearInterval(interval);
  interval = null;
  deadline = null;
}

async function saveFocusSession() {
  if (!pendingSession || savingSession) return;
  const { day, id } = pendingSession;
  savingSession = true;
  $("timer-status").textContent = "Focus session complete. Saving…";
  drawTimer();
  try {
    const result = await api(day, { action: "record-focus", id });
    pendingSession = null;
    lastFocusCount = { day, sessions: result.sessions };
    if (day === activeDay && snapshot) {
      snapshot.sessions = Math.max(snapshot.sessions, result.sessions);
      drawStats();
    }
    $("timer-status").textContent = "Focus session logged. Time for a break.";
  } catch {
    $("timer-status").textContent = "Session complete. The save couldn’t be confirmed.";
  } finally {
    savingSession = false;
    drawTimer();
  }
}

function syncTimer() {
  if (deadline === null) return false;
  remaining = Math.max(0, deadline - Date.now());
  if (remaining > 0) {
    drawTimer();
    return false;
  }

  const completedDay = dayKey(new Date(deadline));
  stopTimer();
  timerState = "complete";
  if (mode === "focus") {
    pendingSession = { day: completedDay, id: crypto.randomUUID() };
    void saveFocusSession();
  } else {
    $("timer-status").textContent = "Break complete. Ready to focus?";
    drawTimer();
  }
  return true;
}

function resetTimer(message) {
  stopTimer();
  remaining = durations[mode] * 60_000;
  timerState = "ready";
  $("timer-status").textContent = message;
  drawTimer();
}

$("timer-start").addEventListener("click", () => {
  if (pendingSession || syncTimer()) return;
  if (deadline !== null) {
    stopTimer();
    timerState = "paused";
    $("timer-status").textContent = "Paused. Resume when you’re ready.";
  } else {
    if (remaining <= 0) remaining = durations[mode] * 60_000;
    deadline = Date.now() + remaining;
    timerState = "running";
    $("timer-status").textContent = mode === "focus" ? "Focus on one task." : "Enjoy your break.";
    interval = setInterval(syncTimer, 250);
  }
  drawTimer();
});

$("timer-reset").addEventListener("click", () => {
  syncTimer();
  if (!pendingSession) resetTimer("Timer reset.");
});
$("timer-retry").addEventListener("click", () => void saveFocusSession());
$("timer-discard").addEventListener("click", () => {
  pendingSession = null;
  $("timer-status").textContent = "Session closed. Time for a break.";
  drawTimer();
  $("timer-start").focus();
});
document.querySelectorAll("[data-mode]").forEach((control) => {
  control.addEventListener("click", () => {
    syncTimer();
    if (pendingSession || mode === control.dataset.mode) return;
    mode = control.dataset.mode;
    resetTimer(mode === "focus" ? "Ready when you are." : "Ready for a break.");
  });
});

$("timer-settings").addEventListener("click", () => {
  const form = $("settings-form");
  Object.entries(durations).forEach(([name, value]) => { form.elements.namedItem(name).value = value; });
  $("settings-dialog").showModal();
});
$("settings-form").addEventListener("submit", (event) => {
  event.preventDefault();
  durations = Object.fromEntries([...new FormData(event.currentTarget)].map(([name, value]) => [name, Number(value)]));
  resetTimer("Timer durations updated.");
  $("settings-dialog").close();
});

function checkNewDay() {
  const current = dayKey();
  if (current === today || saving || entryDialog.open) return;
  const wasViewingToday = activeDay === today;
  today = current;
  if (wasViewingToday) {
    void loadDay(today);
  } else {
    drawCalendar();
    updateControls();
  }
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    checkNewDay();
    syncTimer();
  }
});
setInterval(checkNewDay, 15_000);

function setNavigation() {
  const hash = location.hash || "#planner";
  document.querySelectorAll(".sidebar-nav a").forEach((link) => {
    if (link.hash === hash) link.setAttribute("aria-current", "location");
    else link.removeAttribute("aria-current");
  });
}
window.addEventListener("hashchange", setNavigation);
setNavigation();
drawTimer();
void loadDay(today);
