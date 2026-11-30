// no framework, didnt need one for this

const API = window.APP_CONFIG.apiUrl.replace(/\/$/, "");
const form = document.getElementById("app-form");
const rows = document.getElementById("rows");
const errorEl = document.getElementById("error");
const submitBtn = document.getElementById("submit-btn");
const cancelBtn = document.getElementById("cancel-btn");

let applications = [];

async function request(path, options = {}) {
  const headers = { "Content-Type": "application/json" };
  if (Auth.enabled) {
    const token = await Auth.token();
    if (!token) return showAuth("login", "Your session expired, please log in again.");
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(`${API}${path}`, { ...options, headers });
  if (res.status === 401) {
    Auth.logOut();
    return showAuth("login", "Your session expired, please log in again.");
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(errorText(body.detail, res.status));
  }
  return res.status === 204 ? null : res.json();
}

// 422s from fastapi come back as a list, turn the first one into something readable
// e.g. "Location: String should have at most 200 characters"
function errorText(detail, status) {
  if (typeof detail === "string") return detail;
  const first = Array.isArray(detail) && detail[0];
  if (!first?.msg) return `Request failed (${status})`;
  const field = String(first.loc?.at(-1) ?? "").replace(/_/g, " ");
  return field ? `${field[0].toUpperCase()}${field.slice(1)}: ${first.msg}` : first.msg;
}

function render() {
  rows.replaceChildren(
    ...sorted(applications).map((app) => {
      const tr = document.createElement("tr");
      // dead ones fade into the background
      if (["rejected", "withdrawn"].includes(app.status)) tr.className = "closed";
      if (needsFollowUp(app)) {
        tr.className = "needs-follow-up";
        tr.title = "No reply for 2+ weeks - time to send a follow-up";
      }
      // deadline beats follow up, its more urgent
      if (hasDeadline(app)) {
        tr.className = "has-deadline";
        tr.title = `Deadline ${app.deadline_on}`;
      }
      const company = app.url
        ? Object.assign(document.createElement("a"), { href: app.url, textContent: app.company, target: "_blank", rel: "noopener" })
        : document.createTextNode(app.company);
      // append/textContent not innerHTML - avoids xss from notes etc
      // [class, label on phones, value]. label only shows on phones where theres no headers
      const cells = [
        ["c-company", "", company],
        ["c-role", "", app.role],
        ["c-salary", "Salary", app.salary],
        ["c-bonus", "Bonus", app.bonus ?? ""],
        ["c-location", "Location", where(app)],
        [`c-status status status-${app.status}`, "", STATUS_LABELS[app.status] ?? app.status],
        ["c-applied", "Applied", app.applied_on],
        [`c-closes${closingSoon(app) ? " closing-soon" : ""}`, "Closes", app.closes_on ?? ""],
      ];
      for (const [cls, label, value] of cells) {
        const td = document.createElement("td");
        td.className = cls;
        if (label) td.dataset.label = label;
        if (value === "" || value == null) td.classList.add("blank"); // hidden on phones
        td.append(value ?? "");
        tr.append(td);
      }
      tr.append(deadlineCell(app), followUpCell(app));
      const actions = document.createElement("td");
      actions.className = "c-actions";
      const wrap = document.createElement("div");
      wrap.className = "row-actions";
      wrap.append(button("Edit", () => startEdit(app)), button("Delete", () => remove(app)));
      actions.append(wrap);
      tr.append(actions);
      return tr;
    }),
  );
  document.getElementById("empty").hidden = applications.length > 0;
  showSort();
  showStats();
}

// the little count boxes up top. "in the running" = anything not rejected/withdrawn, offers count
function showStats() {
  const running = applications.filter((a) => !["rejected", "withdrawn"].includes(a.status)).length;
  const chase = applications.filter(needsFollowUp).length;
  const stat = (n, label, cls = "") => {
    const div = Object.assign(document.createElement("div"), { className: `stat ${cls}` });
    div.append(
      Object.assign(document.createElement("strong"), { textContent: n }),
      Object.assign(document.createElement("span"), { textContent: label }),
    );
    return div;
  };
  const tiles = [stat(applications.length, "applied to"), stat(running, "still in the running")];
  if (chase) tiles.push(stat(chase, "to follow up", "chase"));
  document.getElementById("summary").replaceChildren(...tiles);
}

// "Leeds · hybrid", or just one of them if thats all there is
const MODES = { remote: "Remote", hybrid: "Hybrid", onsite: "On\u2011site" }; // non breaking hyphen
function where(app) {
  return [app.location, MODES[app.work_mode]].filter(Boolean).join(" · ");
}

// --- sorting. click a header (or the dropdown on phones), click again to flip it ---

// order they happen in, used for sorting
const STATUS_ORDER = ["applied", "online_assessment", "interviewing", "assessment_centre", "offer", "rejected", "withdrawn"];
const STATUS_LABELS = { online_assessment: "Online Assessment", assessment_centre: "Assessment Centre" };
const sortSelect = document.getElementById("sort-select");
let sort = { key: "applied_on", dir: "desc" };
try {
  const saved = JSON.parse(localStorage.getItem("sort"));
  if (saved?.key) sort = saved;
} catch {} // private mode etc, just use the default

function sortValue(app, key) {
  if (key === "location") return where(app).toLowerCase();
  if (key === "salary") return salaryNumber(app.salary);
  if (key === "status") return STATUS_ORDER.indexOf(app.status);
  if (key === "followed_up") return app.followed_up ? 1 : 0;
  const v = app[key];
  return typeof v === "string" ? v.toLowerCase() : v;
}

// "£32,000 - £36,000 a year" -> 32000, "£45k" -> 45000. null if theres no number in it
function salaryNumber(text) {
  const m = (text || "").replace(/,/g, "").match(/(\d+(?:\.\d+)?)\s*(k\b)?/i);
  if (!m) return null;
  return parseFloat(m[1]) * (m[2] ? 1000 : 1);
}

function sorted(list) {
  const flip = sort.dir === "desc" ? -1 : 1;
  return [...list].sort((a, b) => {
    const x = sortValue(a, sort.key);
    const y = sortValue(b, sort.key);
    // blanks always go at the bottom whichever way round
    const xBlank = x == null || x === "";
    const yBlank = y == null || y === "";
    if (xBlank || yBlank) return xBlank - yBlank;
    if (x < y) return -flip;
    if (x > y) return flip;
    // ties - newest application first
    return b.applied_on.localeCompare(a.applied_on);
  });
}

function setSort(key, dir) {
  sort = { key, dir };
  try { localStorage.setItem("sort", JSON.stringify(sort)); } catch {}
  render();
}

function showSort() {
  document.querySelectorAll("button.sort").forEach((b) => {
    const on = b.dataset.sort === sort.key;
    b.dataset.dir = on ? sort.dir : "";
    b.closest("th").setAttribute("aria-sort", on ? (sort.dir === "asc" ? "ascending" : "descending") : "none");
  });
  const value = `${sort.key}:${sort.dir}`;
  // the dropdown doesnt have every combo, leave it alone if this one isnt in there
  if ([...sortSelect.options].some((o) => o.value === value)) sortSelect.value = value;
}

document.querySelectorAll("button.sort").forEach((b) => {
  b.addEventListener("click", () => {
    const key = b.dataset.sort;
    // dates + salary start biggest/newest first, everything else a-z
    const first = ["applied_on", "salary"].includes(key) ? "desc" : "asc";
    const dir = sort.key === key ? (sort.dir === "asc" ? "desc" : "asc") : first;
    setSort(key, dir);
  });
});
sortSelect.addEventListener("change", () => setSort(...sortSelect.value.split(":")));

// applied 2+ weeks ago, heard nothing back (still "applied") and not chased yet
const FOLLOW_UP_DAYS = 14;
function needsFollowUp(app) {
  if (app.status !== "applied" || app.followed_up) return false;
  const days = (new Date() - new Date(app.applied_on)) / 86400000;
  return days >= FOLLOW_UP_DAYS;
}

// got a date in and the application isnt dead
function hasDeadline(app) {
  return Boolean(app.deadline_on) && !["rejected", "withdrawn"].includes(app.status);
}

// date box right in the table, x to clear it once its done
function deadlineCell(app) {
  const td = document.createElement("td");
  td.className = "deadline";
  const today = new Date().toISOString().slice(0, 10);
  if (app.deadline_on && app.deadline_on < today) td.classList.add("overdue");
  const input = Object.assign(document.createElement("input"), { type: "date", value: app.deadline_on ?? "" });
  input.setAttribute("aria-label", `Outstanding deadline for ${app.company}`);
  const save = async (value) => {
    input.disabled = true;
    try {
      const updated = await request(`/applications/${app.id}`, {
        method: "PUT",
        body: JSON.stringify({ ...app, deadline_on: value || null }),
      });
      if (updated) Object.assign(app, updated);
      render();
    } catch (err) {
      input.value = app.deadline_on ?? "";
      input.disabled = false;
      errorEl.textContent = err.message;
    }
  };
  // typing the year fires change on the first digit (year 0002) which saved + redrew
  // the table mid typing. so only save once its a real year, or when you click off it
  const realYear = (v) => Number(v.slice(0, 4)) >= 2000;
  input.addEventListener("change", () => {
    if (realYear(input.value)) save(input.value);
  });
  input.addEventListener("blur", () => {
    if (input.disabled || input.value === (app.deadline_on ?? "")) return;
    if (!input.value || realYear(input.value)) save(input.value);
    else input.value = app.deadline_on ?? ""; // half typed rubbish, put it back
  });
  // headers are hidden on phones so it needs saying what the date is
  td.append(Object.assign(document.createElement("span"), { className: "phone-only", textContent: "Deadline " }), input);
  if (app.deadline_on) {
    const clear = button("\u00d7", () => save(""));
    clear.title = "Done - clear the deadline";
    clear.setAttribute("aria-label", `Clear deadline for ${app.company}`);
    td.append(clear);
  }
  return td;
}

// tick box in the table so you dont have to open the edit form
function followUpCell(app) {
  const td = document.createElement("td");
  td.className = "follow-up";
  const label = document.createElement("label");
  const box = Object.assign(document.createElement("input"), { type: "checkbox", checked: app.followed_up });
  box.setAttribute("aria-label", `Followed up with ${app.company}`);
  box.addEventListener("change", async () => {
    box.disabled = true;
    try {
      // PUT wants the whole thing, extra fields like id get ignored by the api
      const updated = await request(`/applications/${app.id}`, {
        method: "PUT",
        body: JSON.stringify({ ...app, followed_up: box.checked }),
      });
      if (updated) Object.assign(app, updated);
      render();
    } catch (err) {
      box.checked = !box.checked;
      box.disabled = false;
      errorEl.textContent = err.message;
    }
  });
  // label text only shows on phones where the table headers are hidden
  label.append(box, Object.assign(document.createElement("span"), { textContent: " Followed up" }));
  td.append(label);
  return td;
}

// still open and closes in the next week
function closingSoon(app) {
  if (!app.closes_on || app.status !== "applied") return false;
  const days = (new Date(app.closes_on) - new Date()) / 86400000;
  return days >= -1 && days <= 7;
}

function button(label, onClick) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "secondary small";
  b.textContent = label;
  b.addEventListener("click", onClick);
  return b;
}

async function load() {
  try {
    applications = (await request("/applications")) ?? [];
    render();
  } catch (err) {
    errorEl.textContent = `Could not load applications: ${err.message}`;
  }
}

function startEdit(app) {
  for (const [key, value] of Object.entries(app)) {
    if (form.elements[key]) form.elements[key].value = formValue(value);
  }
  form.elements.followed_up.checked = Boolean(app.followed_up);
  submitBtn.textContent = "Save changes";
  cancelBtn.hidden = false;
  form.scrollIntoView({ behavior: "smooth" });
}

// skills is a list in the api but a comma separated box in the form
function formValue(value) {
  return Array.isArray(value) ? value.join(", ") : (value ?? "");
}

function resetForm() {
  form.reset();
  form.elements.id.value = "";
  form.elements.applied_on.valueAsDate = new Date();
  document.getElementById("job-paste").value = "";
  autofillMsg.textContent = "";
  submitBtn.textContent = "Add application";
  cancelBtn.hidden = true;
  errorEl.textContent = "";
}

async function remove(app) {
  if (!confirm(`Delete ${app.role} at ${app.company}?`)) return;
  await request(`/applications/${app.id}`, { method: "DELETE" });
  await load();
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  const id = data.id;
  delete data.id;
  if (!data.url) delete data.url;
  if (!data.closes_on) delete data.closes_on;
  if (!data.deadline_on) data.deadline_on = null; // null clears it, missing would too but be explicit
  if (!data.work_mode) delete data.work_mode;
  data.skills = data.skills.split(",").map((s) => s.trim()).filter(Boolean);
  data.followed_up = form.elements.followed_up.checked; // unticked boxes arent in FormData
  try {
    await request(id ? `/applications/${id}` : "/applications", {
      method: id ? "PUT" : "POST",
      body: JSON.stringify(data),
    });
    resetForm();
    await load();
  } catch (err) {
    errorEl.textContent = err.message;
  }
});

cancelBtn.addEventListener("click", resetForm);

// --- paste a job ad, ai fills the form in. you still check it and hit save ---

const autofillBtn = document.getElementById("fill-btn");
const autofillMsg = document.getElementById("fill-msg");

autofillBtn.addEventListener("click", async () => {
  const text = document.getElementById("job-paste").value.trim();
  if (text.length < 12) {
    autofillMsg.textContent = "Paste the job ad or a link in first.";
    return;
  }
  autofillBtn.disabled = true;
  autofillMsg.textContent = text.startsWith("http") ? "Opening the link..." : "Reading the ad...";
  errorEl.textContent = "";
  try {
    const fields = await request("/extract", { method: "POST", body: JSON.stringify({ text }) });
    if (!fields) return;
    let filled = 0;
    for (const [key, value] of Object.entries(fields)) {
      // only fill what it found, dont wipe things you've typed
      if (!form.elements[key] || value == null || value === "" || value.length === 0) continue;
      form.elements[key].value = formValue(value);
      filled++;
    }
    autofillMsg.textContent = filled
      ? `Filled in ${filled} fields, check them over then save.`
      : "Couldn't find much in that, fill it in manually.";
  } catch (err) {
    autofillMsg.textContent = "";
    errorEl.textContent = err.message;
  } finally {
    autofillBtn.disabled = false;
  }
});

// --- login / sign up ---

const authSection = document.getElementById("auth");
const authForm = document.getElementById("auth-form");
const authError = document.getElementById("auth-error");
const authMsg = document.getElementById("auth-msg");
let authMode = "login"; // login | signup | confirm

function showAuth(mode, message = "") {
  authMode = mode;
  const titles = { login: "Log in", signup: "Create an account", confirm: "Check your email" };
  const buttons = { login: "Log in", signup: "Sign up", confirm: "Confirm" };
  document.getElementById("auth-title").textContent = titles[mode];
  document.getElementById("auth-submit").textContent = buttons[mode];
  document.getElementById("auth-toggle").textContent =
    mode === "login" ? "Need an account? Sign up" : "Already have an account? Log in";
  document.getElementById("password-field").hidden = mode === "confirm";
  authForm.elements.password.required = mode !== "confirm";
  authForm.elements.password.autocomplete = mode === "signup" ? "new-password" : "current-password";
  document.getElementById("code-field").hidden = mode !== "confirm";
  authForm.elements.code.required = mode === "confirm";
  document.getElementById("resend-btn").hidden = mode !== "confirm";
  authMsg.textContent = message;
  authError.textContent = "";
  authSection.hidden = false;
  document.getElementById("tracker").hidden = true;
  document.getElementById("account").hidden = true;
  document.getElementById("summary").replaceChildren();
}

function showTracker() {
  authSection.hidden = true;
  document.getElementById("tracker").hidden = false;
  if (Auth.enabled) {
    document.getElementById("who").textContent = Auth.email();
    document.getElementById("account").hidden = false;
  }
  // auto-fill is only switched on for some accounts
  document.getElementById("job-import").hidden = Auth.enabled && !Auth.groups().includes("autofill");
  resetForm();
  load();
}

authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const { email, password, code } = Object.fromEntries(new FormData(authForm));
  authError.textContent = "";
  try {
    if (authMode === "signup") {
      await Auth.signUp(email, password);
      showAuth("confirm", `We've emailed a code to ${email}.`);
    } else if (authMode === "confirm") {
      await Auth.confirm(email, code);
      if (authForm.elements.password.value) {
        await Auth.logIn(email, authForm.elements.password.value);
        showTracker();
      } else {
        showAuth("login", "Account confirmed, you can log in now.");
      }
    } else {
      await Auth.logIn(email, password);
      authForm.reset();
      showTracker();
    }
  } catch (err) {
    if (err.code === "UserNotConfirmedException") {
      showAuth("confirm", "You need to confirm your email first. Enter the code we sent you.");
    } else {
      authError.textContent = err.message;
    }
  }
});

document.getElementById("auth-toggle").addEventListener("click", () => {
  showAuth(authMode === "login" ? "signup" : "login");
});

document.getElementById("resend-btn").addEventListener("click", async () => {
  try {
    await Auth.resendCode(authForm.elements.email.value);
    authMsg.textContent = "Sent a new code.";
  } catch (err) {
    authError.textContent = err.message;
  }
});

document.getElementById("logout-btn").addEventListener("click", () => {
  Auth.logOut();
  applications = [];
  showAuth("login");
});

// start
if (Auth.enabled && !Auth.email()) showAuth("login");
else showTracker();
