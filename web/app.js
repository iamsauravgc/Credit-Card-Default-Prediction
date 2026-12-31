const $ = (q) => document.querySelector(q);
const form = $("#client");
const drag = $("#drag");
const chart = $("#chart");

const EXAMPLES = {
  steady: { LIMIT_BAL: 300000, AGE: 41, PAY_0: -1, PAY_2: -1, PAY_3: -1, BILL_AMT1: 12000, PAY_AMT1: 12000, BILL_AMT2: 9000, PAY_AMT2: 9000 },
  typical: { LIMIT_BAL: 50000, AGE: 30, PAY_0: 0, PAY_2: 0, PAY_3: 0, BILL_AMT1: 5000, PAY_AMT1: 2000, BILL_AMT2: 3000, PAY_AMT2: 1500 },
  late: { LIMIT_BAL: 50000, AGE: 30, PAY_0: 2, PAY_2: 0, PAY_3: 0, BILL_AMT1: 48000, PAY_AMT1: 0, BILL_AMT2: 47000, PAY_AMT2: 2000 },
};
const NAMES = {
  LIMIT_BAL: "Credit limit", AGE: "Age", PAY_0: "September repayment", PAY_2: "August repayment", PAY_3: "July repayment",
  BILL_AMT1: "September bill", BILL_AMT2: "August bill", PAY_AMT1: "Paid in September", PAY_AMT2: "Paid in August",
};
const TICKS = ["Not used", "Paid in full", "Part paid", "1 month late", "2 months", "3 months", "4 months", "5 months", "6 months", "7 months", "8 months"];
const OPENERS = ["An unused card", "Paying in full", "Paying part of the bill", "One month late", "Two months late", "Three months late",
  "Four months late", "Five months late", "Six months late", "Seven months late", "Eight months late"];
const money = (n) => (n < 0 ? "−" : "") + "NT$" + Math.abs(n).toLocaleString("en-US");
const status = (v) => form.elements.PAY_2.querySelector(`option[value="${v}"]`)?.textContent ?? String(v);
const factText = (f, v) => (f === "AGE" ? `${v} years` : f.startsWith("PAY_") && !f.includes("AMT") ? status(v) : money(v));
const oneDecimal = (p) => (p * 100).toFixed(1).replace(/\.0$/, "");

function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}

/* The curve: this client scored at every September repayment status */
let risks = null; // what the API returned
let shown = null; // what is on screen while it moves
let threshold = 0;
let frame;
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const at = () => Number(drag.value) + 2;

TICKS.forEach((t) => $("#ticks").append(el("span", t)));
TICKS.forEach(() => {
  const c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
  c.setAttribute("r", 4);
  $("#points").append(c);
});

function paint() {
  const i = at();
  [...$("#ticks").children].forEach((t, k) => { t.classList.toggle("on", k === i); t.classList.toggle("near", Math.abs(k - i) < 3); });
  drag.setAttribute("aria-valuetext", status(drag.value));
  if (!shown) return;
  const w = chart.clientWidth, h = $("#chart svg").clientHeight;
  const x = (k) => (w * (k + 0.5)) / shown.length;
  const y = (p) => h - 2 - p * (h - 24);
  let d = `M0 ${y(shown[0])}L${x(0)} ${y(shown[0])}`;
  for (let k = 1; k < shown.length; k++) {
    const mid = (x(k - 1) + x(k)) / 2;
    d += `C${mid} ${y(shown[k - 1])} ${mid} ${y(shown[k])} ${x(k)} ${y(shown[k])}`;
  }
  d += `L${w} ${y(shown.at(-1))}`;
  const line = y(threshold);
  $("#line").setAttribute("d", d);
  $("#area").setAttribute("d", `${d}V${h}H0Z`);
  $("#flag").setAttribute("d", `M0 ${line}H${w}`);
  $("#stem").setAttribute("d", `M${x(i)} ${y(shown[i])}V${h}`);
  $("#ink").setAttribute("y2", h);
  [...$("#ink").children].forEach((s, k) => s.setAttribute("offset", [0, (line - 10) / h, (line + 4) / h, 1][k]));
  [...$("#points").children].forEach((c, k) => { c.setAttribute("cx", x(k)); c.setAttribute("cy", y(shown[k])); });
  $("#dot").setAttribute("cx", x(i));
  $("#dot").setAttribute("cy", y(shown[i]));
  chart.classList.toggle("high", shown[i] >= threshold);
  const label = $("#flag-label");
  label.textContent = `Flagged at ${oneDecimal(threshold)}% or above`;
  label.style.transform = `translateY(${line - 28}px)`;
}
function moveTo(next) {
  cancelAnimationFrame(frame);
  risks = next;
  const from = shown ?? next.map(() => 0);
  if (calm.matches) { shown = next; return paint(); }
  const start = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - start) / 420), ease = 1 - (1 - t) ** 4;
    shown = next.map((v, k) => from[k] + (v - from[k]) * ease);
    paint();
    if (t < 1) frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
}
new ResizeObserver(paint).observe(chart);

function drawHeadline() {
  if (!risks) return;
  const p = risks[at()], high = p >= threshold;
  const n = Math.round(p * 100);
  const article = n === 8 || n === 11 || n === 18 || (n >= 80 && n < 90) ? "an " : "a ";
  const [lead, figure] = p < 0.005 ? ["", "less than 1% risk"] : [article, `${n}% risk`];
  $("#sentence").replaceChildren(`${OPENERS[at()]} means ${lead}`, el("b", figure, high ? "hot" : "cool"), " of missing the next payment.");
  $("#verdict").replaceChildren(
    el("strong", high ? "Flagged as high risk." : "Not flagged."),
    ` This client scores ${oneDecimal(p)}%. Drag the dot to change September’s payment and watch the risk move.`);
}

/* Reasons: a running total, each bar starting where the last one ended */
function drawReasons(r) {
  let total = r.baseline * 100;
  const rows = [{ title: "Average client", detail: "before any facts", from: 0, to: total, cls: "total" }];
  for (const x of r.reasons) {
    const next = total + x.push * 100;
    rows.push({ title: NAMES[x.feature], detail: factText(x.feature, x.value), from: total, to: next, cls: x.push > 0 ? "up" : "down" });
    total = next;
  }
  rows.push({ title: "This client", detail: "risk of missing a payment", from: 0, to: r.probability_of_default * 100, cls: "total last" });
  const top = Math.min(100, Math.ceil((Math.max(...rows.map((x) => Math.max(x.from, x.to))) + 1) / 10) * 10);
  $("#reasons").replaceChildren(...rows.map((x) => {
    const n = Math.abs(x.to - x.from), whole = x.cls.startsWith("total");
    const li = el("li", null, x.cls), fact = el("div", null, "what"), track = el("div", null, "track"), bar = el("i");
    fact.append(el("b", x.title), el("span", x.detail));
    track.setAttribute("aria-hidden", "true");
    bar.style.left = `${(Math.min(x.from, x.to) / top) * 100}%`;
    bar.style.width = `${(n / top) * 100}%`;
    track.append(bar);
    li.append(fact, track, el("output", (whole || n < 0.05 ? "" : x.cls === "up" ? "+" : "−") + n.toFixed(1) + (whole ? "%" : "")));
    return li;
  }));
}

function drawUnavailable(message) {
  cancelAnimationFrame(frame);
  risks = shown = null;
  chart.classList.add("off");
  $("#sentence").textContent = "No score right now.";
  $("#verdict").textContent = message;
  $("#reasons").replaceChildren(el("li", "The reasons appear once a client is scored.", "empty"));
}

/* Form */
const fields = [...form.elements].filter((f) => f.name);
const numbers = fields.filter((f) => f.type === "number");
const label = (f) => f.closest("label").firstChild.textContent;
function valid() {
  const bad = numbers.filter((f) => {
    const v = f.validity;
    const ok = f.value !== "" && !v.badInput && !v.rangeUnderflow && !v.rangeOverflow && Number.isInteger(+f.value);
    f.setAttribute("aria-invalid", String(!ok));
    return !ok;
  });
  const show = (n) => Number(n).toLocaleString("en-US");
  $("#error").textContent = bad.length ? `${label(bad[0])}: enter a whole number from ${show(bad[0].min)} to ${show(bad[0].max)}. The score is out of date until you do.` : "";
  return !bad.length;
}
const client = () => Object.fromEntries(fields.map((f) => [f.name, Number(f.value)]));
const fit = () => numbers.forEach((f) => { f.style.width = `${Math.max(1, f.value.length) + 0.3}ch`; });

let logging = false; // the API says whether this copy keeps scores
let pending;
async function ask(path, signal) {
  const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(client()), signal });
  if (!res.ok) throw new Error(res.status === 503 ? "No trained model is loaded. If the pipeline is still running, wait for training to finish, then change any fact." : "The model could not score this client. Check the facts and try again.");
  return res.json();
}
async function score(log, curve = true) {
  pending?.abort();
  const mine = (pending = new AbortController());
  const slow = setTimeout(() => { if (!risks) $("#verdict").textContent = "The server is waking up. The first score can take about 20 seconds."; }, 3000);
  try {
    const [c, r] = await Promise.all([curve || !risks ? ask("curve", mine.signal) : null, ask(`predict?log=${log}`, mine.signal)]);
    if (mine !== pending) return null;
    chart.classList.remove("off");
    if (c) { threshold = c.threshold; moveTo(c.risks); }
    drawHeadline();
    drawReasons(r);
    return r;
  } catch (e) {
    if (e.name === "AbortError") return null;
    drawUnavailable(e instanceof TypeError ? "The scoring API is not answering. Start it, then change any fact to try again." : e.message);
    return null;
  } finally {
    clearTimeout(slow);
  }
}

let timer;
let stale = false; // a fact other than September's repayment changed, so the curve did too
function edited(e) {
  clearTimeout(timer);
  $("#logged").textContent = "";
  fit();
  document.querySelectorAll("[data-example]").forEach((b) => {
    const ex = EXAMPLES[b.dataset.example];
    b.setAttribute("aria-pressed", String(fields.every((f) => f.value !== "" && Number(f.value) === ex[f.name])));
  });
  stale ||= e?.target !== drag;
  if (!stale) drawHeadline(); // already known from the curve
  paint();
  if (valid()) timer = setTimeout(() => { const c = stale; score(false, c).then((r) => { if (r && c) stale = false; }); }, 250);
  else pending?.abort();
}
function load(name) {
  fields.forEach((f) => { f.value = EXAMPLES[name][f.name]; });
  edited();
}
form.addEventListener("input", edited);
drag.addEventListener("input", edited);
document.querySelectorAll("[data-example]").forEach((b) => b.addEventListener("click", () => load(b.dataset.example)));
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  clearTimeout(timer);
  if (!valid()) return form.querySelector('[aria-invalid="true"]').focus();
  const button = $(".primary");
  button.disabled = true;
  const r = await score(true);
  button.disabled = false;
  if (!r || !logging) return;
  $("#logged").textContent = r.logged ? "Logged. It is now first in the list at the bottom of the page." : "Scored, but not logged: the log database is not reachable.";
  if (r.logged) drawHistory();
});

/* Model quality */
function test(count, title, inside, outside, note) {
  const box = el("div", null, "test"), figure = el("div", String(count), "figure"), split = el("div", null, "split");
  figure.setAttribute("aria-hidden", "true");
  split.setAttribute("aria-hidden", "true");
  split.style.gridTemplateColumns = `${count}fr ${100 - count}fr`;
  split.append(el("span", inside), el("span", outside));
  box.append(figure, el("h3", title), split, el("p", note));
  return box;
}
async function drawModel() {
  try {
    const res = await fetch("model");
    if (!res.ok) throw new Error();
    const m = await res.json();
    logging = m.logging;
    if (logging) {
      $(".primary").hidden = false;
      $("#log-note").textContent = "They appear in the list below.";
      $("#log").hidden = false;
      drawHistory();
    }
    const right = Math.round(m.metrics.precision * 100);
    const caught = Math.round(m.metrics.recall * 100);
    $("#trust-lead").textContent = `Tested on ${m.test_clients.toLocaleString("en-US")} clients the model never saw while learning. It is useful, and often wrong.`;
    $("#tests").replaceChildren(
      test(right, `Of 100 clients it flags, ${right} miss the payment`, "Really missed", "False alarm", `The other ${100 - right} were false alarms. Picking clients at random would find ${Math.round(m.base_rate * 100)}.`),
      test(caught, `Of 100 clients who miss a payment, it catches ${caught}`, "Caught", "Slipped through", `The other ${100 - caught} slip through. A lower flag line would catch more and raise more false alarms.`));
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

load("late");
drawModel();
