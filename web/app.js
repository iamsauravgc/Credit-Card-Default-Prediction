const $ = (q) => document.querySelector(q);
const form = $("#client");
const crowd = $(".crowd");
const NS = "http://www.w3.org/2000/svg";

const EXAMPLES = {
  steady: { LIMIT_BAL: 300000, AGE: 41, PAY_0: -1, PAY_2: -1, PAY_3: -1, BILL_AMT1: 12000, PAY_AMT1: 12000, BILL_AMT2: 9000, PAY_AMT2: 9000 },
  typical: { LIMIT_BAL: 50000, AGE: 30, PAY_0: 0, PAY_2: 0, PAY_3: 0, BILL_AMT1: 5000, PAY_AMT1: 2000, BILL_AMT2: 3000, PAY_AMT2: 1500 },
  late: { LIMIT_BAL: 50000, AGE: 30, PAY_0: 2, PAY_2: 0, PAY_3: 0, BILL_AMT1: 48000, PAY_AMT1: 0, BILL_AMT2: 47000, PAY_AMT2: 2000 },
};
const NAMES = {
  LIMIT_BAL: "Credit limit", AGE: "Age", PAY_0: "September repayment", PAY_2: "August repayment", PAY_3: "July repayment",
  BILL_AMT1: "September bill", BILL_AMT2: "August bill", PAY_AMT1: "Paid in September", PAY_AMT2: "Paid in August",
};
const money = (n) => (n < 0 ? "−" : "") + "NT$" + Math.abs(n).toLocaleString("en-US");
const status = (v) => form.elements.PAY_0.querySelector(`option[value="${v}"]`)?.textContent ?? String(v);
const factText = (f, v) => (f === "AGE" ? `${v} years` : f.startsWith("PAY_") && !f.includes("AMT") ? status(v) : money(v));
const per100 = (p) => (p > 0 && p < 0.005 ? "fewer than 1" : p < 1 && p >= 0.995 ? "more than 99" : String(Math.round(p * 100)));

function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function person(width = 36) {
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${width} 112`);
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(NS, "use");
  use.setAttribute("href", "#person");
  use.setAttribute("width", 36);
  use.setAttribute("height", 112);
  svg.append(use);
  return svg;
}

/* A row of figures; the last one is cut to show a part of a person. */
function people(count, cls = "") {
  const row = el("div", null, `row ${cls}`);
  row.setAttribute("aria-hidden", "true");
  const whole = Math.floor(count);
  for (let i = 0; i < whole; i++) row.append(person());
  const part = count - whole;
  if (part >= 0.25) {
    const cut = person(36 * part);
    cut.style.width = `${13 * part}px`;
    row.append(cut);
  }
  return row;
}

const figures = Array.from({ length: 100 }, () => person());
crowd.append(...figures);

function drawCrowd(p) {
  const n = Math.round(p * 100);
  crowd.classList.remove("off");
  const changed = figures.filter((f, i) => f.classList.contains("miss") !== i < n);
  const pace = Math.min(14, 700 / Math.max(changed.length, 1));
  figures.forEach((f) => f.classList.remove("turn"));
  void crowd.offsetWidth; // restart the turn animation
  changed.forEach((f, i) => { f.style.setProperty("--wait", `${i * pace}ms`); f.classList.add("turn"); });
  figures.forEach((f, i) => f.classList.toggle("miss", i < n));
  crowd.setAttribute("aria-label", `One hundred figures, ${n} of them red`);
}

function drawResult(r) {
  const s = $("#sentence");
  s.replaceChildren("Of 100 clients like this, ", el("b", per100(r.probability_of_default)), " would miss next month’s payment.");
  drawCrowd(r.probability_of_default);
  const line = (r.threshold * 100).toFixed(1).replace(/\.0$/, "");
  $("#verdict").replaceChildren(
    el("strong", r.prediction ? "Flagged as high risk." : "Not flagged.", r.prediction ? "flagged" : ""),
    ` The model flags anyone at ${line} in 100 or above. This client scores ${(r.probability_of_default * 100).toFixed(1)}.`);

  const list = $("#reasons");
  const item = (title, detail, count, sign, cls) => {
    const li = el("li", null, cls === "total" ? "total" : "");
    const fact = el("div", null, "fact");
    fact.append(el("b", title), detail);
    li.append(fact, el("output", sign + count.toFixed(1), cls === "up" ? "up-n" : cls === "down" ? "down-n" : ""), people(count, cls === "up" || cls === "down" ? cls : "count"));
    return li;
  };
  list.replaceChildren(
    item("Average client", "before any facts", r.baseline * 100, "", "start"),
    ...r.reasons.map((x) => {
      const n = Math.abs(x.push * 100);
      return item(NAMES[x.feature], factText(x.feature, x.value), n, n < 0.05 ? "" : x.push > 0 ? "+" : "−", x.push > 0 ? "up" : "down");
    }),
    item("This client", "out of 100", r.probability_of_default * 100, "", "total"));
}

function drawUnavailable(message) {
  $("#sentence").textContent = "No score right now.";
  $("#verdict").textContent = message;
  crowd.classList.add("off");
  figures.forEach((f) => f.classList.remove("miss", "turn"));
  crowd.setAttribute("aria-label", "One hundred empty figures; no score available");
  $("#reasons").replaceChildren(el("li", "The reasons appear once a client is scored."));
}

/* Form */
const fields = [...form.querySelectorAll("input, select")];
function check(input) {
  if (input.tagName === "SELECT") return true;
  const note = $(`#e-${input.name}`);
  const v = input.validity;
  const show = (n) => Number(n).toLocaleString("en-US");
  const ok = input.value !== "" && !v.badInput && !v.rangeUnderflow && !v.rangeOverflow && Number.isInteger(+input.value);
  note.hidden = ok;
  note.textContent = ok ? "" : `Enter a whole number from ${show(input.min)} to ${show(input.max)}.`;
  input.setAttribute("aria-invalid", String(!ok));
  return ok;
}
const valid = () => fields.map(check).every(Boolean);
const client = () => Object.fromEntries(fields.map((f) => [f.name, Number(f.value)]));

let logging = false; // the API says whether this copy keeps scores
let pending;
async function score(log) {
  pending?.abort();
  const mine = (pending = new AbortController());
  try {
    const res = await fetch(`predict?log=${log}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(client()), signal: mine.signal,
    });
    if (!res.ok) throw new Error(res.status === 503 ? "No trained model is loaded. If the pipeline is still running, wait for training to finish, then change any fact." : "The model could not score this client. Check the facts and try again.");
    const r = await res.json();
    if (mine !== pending) return null;
    drawResult(r);
    return r;
  } catch (e) {
    if (e.name === "AbortError") return null;
    drawUnavailable(e instanceof TypeError ? "The scoring API is not answering. Start it, then change any fact to try again." : e.message);
    return null;
  }
}

let timer;
function edited() {
  clearTimeout(timer);
  $("#logged").textContent = "";
  document.querySelectorAll("[data-example]").forEach((b) => {
    const ex = EXAMPLES[b.dataset.example];
    b.setAttribute("aria-pressed", String(fields.every((f) => f.value !== "" && Number(f.value) === ex[f.name])));
  });
  if (valid()) timer = setTimeout(() => score(false), 250);
  else {
    pending?.abort();
    $("#verdict").textContent = "This score is out of date. Correct the marked facts to update it.";
  }
}
function load(name) {
  fields.forEach((f) => { f.value = EXAMPLES[name][f.name]; });
  edited();
}
form.addEventListener("input", edited);
document.querySelectorAll("[data-example]").forEach((b) => b.addEventListener("click", () => load(b.dataset.example)));
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  clearTimeout(timer);
  if (!valid()) return form.querySelector('[aria-invalid="true"]').focus();
  const button = $(".primary");
  button.disabled = true;
  const r = await score(true);
  button.disabled = false;
  if (!r) return;
  if (!logging) return $("#result").focus();
  $("#logged").textContent = r.logged ? "Logged. It is now first in the list at the bottom of the page." : "Scored, but not logged: the log database is not reachable.";
  if (r.logged) drawHistory();
});

/* Model quality */
function test(title, count, note) {
  const box = el("div");
  const grid = el("div", null, "grid");
  grid.setAttribute("aria-hidden", "true");
  for (let i = 0; i < 100; i++) {
    const p = person();
    if (i < count) p.classList.add("miss");
    grid.append(p);
  }
  box.append(el("h3", title), grid, el("p", note));
  return box;
}
async function drawModel() {
  try {
    const res = await fetch("model");
    if (!res.ok) throw new Error();
    const m = await res.json();
    logging = m.logging;
    if (logging) {
      $(".primary").textContent = "Score and log this client";
      $("#log-note").textContent = "They appear in the list below.";
      $("#log").hidden = false;
      drawHistory();
    }
    const right = Math.round(m.metrics.precision * 100);
    const caught = Math.round(m.metrics.recall * 100);
    $("#trust-lead").textContent = `Tested on ${m.test_clients.toLocaleString("en-US")} clients the model never saw while learning. It is useful, and often wrong.`;
    $("#tests").replaceChildren(
      test(`Of 100 clients it flags, ${right} miss the payment`, right, `The other ${100 - right} were false alarms. Picking clients at random would find ${Math.round(m.base_rate * 100)}.`),
      test(`Of 100 clients who miss a payment, it catches ${caught}`, caught, `The other ${100 - caught} slip through. Red marks the ones it caught. A lower flag line would catch more and raise more false alarms.`));
    const words = m.name.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
    const date = new Date(m.trained_at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
    $("#model-line").textContent = `Model: ${words}, version ${m.version}, trained ${date}. AUC ${m.metrics.auc_roc.toFixed(2)} on the test clients.`;
  } catch {
    $("#trust-lead").textContent = "Test results appear here once a trained model is loaded.";
  }
}

/* Log */
async function drawHistory() {
  const box = $("#history");
  try {
    const res = await fetch("history?limit=8");
    if (!res.ok) throw new Error();
    const rows = await res.json();
    if (!rows.length) return box.replaceChildren(el("p", "Nothing logged yet. Score a client above and it will appear here."));
    const table = el("table");
    const line = (cells, tag) => {
      const tr = el("tr");
      cells.forEach(([t, c]) => { const cell = el(tag, t, c); if (tag === "th") cell.scope = "col"; tr.append(cell); });
      return tr;
    };
    const head = el("thead"), body = el("tbody");
    head.append(line([["Scored"], ["Age", "n age"], ["Credit limit", "n limit"], ["September"], ["Result"], ["In 100", "n"]], "th"));
    rows.forEach((r) => body.append(line([
      [new Date(r.timestamp).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })],
      [r.age, "n age"], [money(r.limit_bal), "n limit"], [status(r.pay_0)],
      [r.risk === "HIGH" ? "Flagged" : "Not flagged", r.risk === "HIGH" ? "flagged" : ""], [(r.probability * 100).toFixed(1), "n"]], "td")));
    table.append(head, body);
    box.replaceChildren(table);
  } catch {
    box.replaceChildren(el("p", "The log database is not reachable, so past scores can’t be shown. Scoring still works."));
  }
}

load("typical");
drawModel();
