"use strict";
/*
 * ScanGate interface wiring.
 * All analysis happens in core.js on this device. This file only renders
 * results; referral text is inserted with textContent, never innerHTML,
 * so pasted text cannot inject markup into the page.
 */

const referralEl = document.getElementById("referral");
const samplesEl = document.getElementById("samples");
const chamberEl = document.getElementById("result");
const gantryEl = document.getElementById("gantry");
const liveEl = document.getElementById("live");

const VERDICT_META = {
  READY: {
    state: "ready",
    meaning: "Complete and no safety topic is outstanding. Ready for a qualified professional to book.",
  },
  NEEDS_INFO: {
    state: "needs",
    meaning: "Information is missing. The gate lists exactly what to ask for before booking.",
  },
  SAFETY_REVIEW: {
    state: "safety",
    meaning: "A safety topic needs human review before this exam is booked. Do not book on this referral alone.",
  },
};

let lastResult = null;
let lampTimers = [];

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/* ---- Referral queue (sample cards) ---- */
const queueCards = window.ScanGate.SAMPLES.map((sample, index) => {
  const expected = window.ScanGate.analyseReferral(sample.text);
  const card = el("button", "queue-card");
  card.type = "button";
  card.appendChild(el("span", "queue-tag", "Queue " + String(index + 1).padStart(2, "0")));
  card.appendChild(el("span", "queue-name", sample.name));
  const expect = el("span", "queue-expect");
  expect.appendChild(document.createTextNode("Gate verdict: "));
  expect.appendChild(el("b", "", expected.verdict.replace("_", " ")));
  card.appendChild(expect);
  card.addEventListener("click", () => {
    referralEl.value = sample.text;
    setActiveCard(card);
    run();
  });
  samplesEl.appendChild(card);
  return card;
});

function setActiveCard(active) {
  queueCards.forEach((card) => card.classList.toggle("is-active", card === active));
}

/* ---- Rendering helpers ---- */
function fillList(id, items, emptyText) {
  const list = document.getElementById(id);
  list.replaceChildren();
  if (!items.length) {
    list.appendChild(el("li", "none", emptyText));
    return;
  }
  items.forEach((item, i) => {
    const li = el("li", "", item);
    li.style.animationDelay = i * 60 + "ms";
    list.appendChild(li);
  });
}

let scoreRaf = null;
let scoreShown = 0;
function animateScore(target) {
  const scoreEl = document.getElementById("score");
  const gaugeFill = document.getElementById("gauge-fill");
  const circumference = 326.7;
  gaugeFill.style.strokeDashoffset = String(circumference * (1 - target / 100));
  if (scoreRaf) cancelAnimationFrame(scoreRaf);
  const from = scoreShown;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || from === target) {
    scoreShown = target;
    scoreEl.textContent = target + "%";
    return;
  }
  const start = performance.now();
  const duration = 450 + Math.min(500, Math.abs(target - from) * 6);
  function tick(now) {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 4);
    scoreShown = from + (target - from) * eased;
    scoreEl.textContent = Math.round(scoreShown) + "%";
    if (t < 1) scoreRaf = requestAnimationFrame(tick);
    else { scoreShown = target; scoreEl.textContent = target + "%"; }
  }
  scoreRaf = requestAnimationFrame(tick);
}

function runLamps() {
  lampTimers.forEach(clearTimeout);
  lampTimers = [];
  const lamps = document.querySelectorAll("#gate-lamps li");
  lamps.forEach((lamp) => lamp.classList.remove("lit"));
  lamps.forEach((lamp, i) => {
    lampTimers.push(setTimeout(() => lamp.classList.add("lit"), 140 + i * 220));
  });
}

function render(result) {
  lastResult = result;
  const meta = VERDICT_META[result.verdict];
  const verdictText = result.verdict.replace("_", " ");

  chamberEl.dataset.state = meta.state;
  gantryEl.dataset.state = meta.state;
  document.getElementById("chamber-state").textContent = liveEl.checked ? "LIVE" : "MANUAL";

  const verdictEl = document.getElementById("verdict");
  verdictEl.textContent = verdictText;
  verdictEl.classList.remove("stamp");
  void verdictEl.offsetWidth; /* restart the stamp animation */
  verdictEl.classList.add("stamp");
  document.getElementById("verdict-meaning").textContent = meta.meaning;
  document.getElementById("gantry-verdict").textContent = verdictText;
  document.getElementById("gantry-sub").textContent =
    "Completeness " + result.completeness + "%" +
    (result.modality ? " · " + result.modality.toUpperCase() : "");

  animateScore(result.completeness);
  runLamps();

  const facts = document.getElementById("facts");
  facts.replaceChildren();
  const factData = [
    ["Modality", result.modality ? result.modality.toUpperCase() : "not stated", !result.modality],
    ["Body part", result.bodyPart || "not stated", !result.bodyPart],
    ["Age", result.age !== null ? result.age + " years" : "not stated", result.age === null],
    ["Sex", result.sex || "not stated", !result.sex],
    ["Contrast", result.contrast ? "requested" : "not requested", false],
  ];
  factData.forEach(([label, value, missing], i) => {
    const fact = el("span", "fact" + (missing ? " is-missing" : ""));
    fact.style.animationDelay = i * 55 + "ms";
    fact.appendChild(el("b", "", label));
    fact.appendChild(el("span", "", value));
    facts.appendChild(fact);
  });

  const urgencyEl = document.getElementById("urgency");
  urgencyEl.replaceChildren();
  if (!result.urgency.estimated) {
    urgencyEl.appendChild(el("p", "urgency-empty", result.urgency.reason + "."));
  } else {
    ["urgent", "priority", "routine"].forEach((label) => {
      const pct = Math.round((result.urgency.probabilities[label] || 0) * 100);
      const row = el("div", "bar-row");
      row.appendChild(el("span", "bar-label", label));
      const track = el("div", "bar-track");
      const fill = el("div", "bar-fill " + label);
      track.appendChild(fill);
      row.appendChild(track);
      row.appendChild(el("span", "bar-pct", pct + "%"));
      urgencyEl.appendChild(row);
      requestAnimationFrame(() => requestAnimationFrame(() => { fill.style.transform = "scaleX(" + pct / 100 + ")"; }));
    });
  }

  fillList("missing", result.missing, "Nothing missing. The referral is complete.");
  fillList("flags", result.flags.map((f) => f.message), "No safety flags.");

  const tbody = document.getElementById("receipts");
  tbody.replaceChildren();
  result.receipts.forEach((receipt, i) => {
    const row = document.createElement("tr");
    row.style.animationDelay = i * 45 + "ms";
    row.appendChild(el("td", "", receipt.check));
    const statusCell = el("td");
    statusCell.appendChild(el("span", "status " + receipt.status.replace(/\s+/g, "-"), receipt.status));
    row.appendChild(statusCell);
    row.appendChild(el("td", "", receipt.detail));
    tbody.appendChild(row);
  });

  fillList("prep-en", result.preparation.en, "Select a modality to see preparation steps.");
  fillList("prep-ur", result.preparation.ur, "Modality likhein to tayyari ke steps yahan ayenge.");

  document.getElementById("copy-status").textContent = "";
}

function updateCharCount() {
  const n = referralEl.value.length;
  document.getElementById("char-count").textContent =
    n + (n === 1 ? " character" : " characters");
}

function run() {
  updateCharCount();
  render(window.ScanGate.analyseReferral(referralEl.value));
}

/* ---- Intake events: live analysis as you type ---- */
let debounce = null;
referralEl.addEventListener("input", () => {
  updateCharCount();
  setActiveCard(null);
  if (!liveEl.checked) return;
  clearTimeout(debounce);
  debounce = setTimeout(run, 320);
});
liveEl.addEventListener("change", () => {
  document.getElementById("chamber-state").textContent = liveEl.checked ? "LIVE" : "MANUAL";
  if (liveEl.checked) run();
});
document.getElementById("analyse").addEventListener("click", run);

/* ---- Clear data: wipe referral and every rendered result ---- */
document.getElementById("clear").addEventListener("click", () => {
  referralEl.value = "";
  setActiveCard(null);
  run(); /* empty referral: honest NEEDS INFO, urgency not estimated */
  referralEl.focus();
});

/* ---- Copy / print ---- */
document.getElementById("copy-summary").addEventListener("click", async () => {
  const status = document.getElementById("copy-status");
  if (!lastResult) return;
  const r = lastResult;
  const lines = [
    "ScanGate verdict: " + r.verdict.replace("_", " ") + " (completeness " + r.completeness + "%)",
    "Modality: " + (r.modality ? r.modality.toUpperCase() : "not stated") +
      " | Body part: " + (r.bodyPart || "not stated") +
      " | Age: " + (r.age !== null ? r.age : "not stated") +
      " | Sex: " + (r.sex || "not stated") +
      " | Contrast: " + (r.contrast ? "requested" : "not requested"),
    "Urgency: " + (r.urgency.estimated
      ? r.urgency.label + " (" + Math.round(r.urgency.confidence * 100) + "% model confidence)"
      : "not estimated, insufficient referral information"),
    "Missing: " + (r.missing.length ? r.missing.join("; ") : "nothing"),
    "Safety flags: " + (r.flags.length ? r.flags.map((f) => f.message).join(" ") : "none"),
    "ScanGate is a completeness aid, not a diagnosis. Final decision: qualified professional.",
  ];
  try {
    await navigator.clipboard.writeText(lines.join("\n"));
    status.textContent = "Summary copied.";
  } catch (err) {
    status.textContent = "Copy blocked by the browser. Use Print report instead.";
  }
});
document.getElementById("print-report").addEventListener("click", () => window.print());

/* ---- Preparation language tabs ---- */
const tabEn = document.getElementById("tab-en");
const tabUr = document.getElementById("tab-ur");
function selectTab(urdu) {
  tabEn.classList.toggle("is-active", !urdu);
  tabUr.classList.toggle("is-active", urdu);
  tabEn.setAttribute("aria-selected", String(!urdu));
  tabUr.setAttribute("aria-selected", String(urdu));
  document.getElementById("prep-en-panel").hidden = urdu;
  document.getElementById("prep-ur-panel").hidden = !urdu;
}
tabEn.addEventListener("click", () => selectTab(false));
tabUr.addEventListener("click", () => selectTab(true));

/* ---- Clock, reveal on scroll ---- */
function tickClock() {
  document.getElementById("clock").textContent =
    new Date().toLocaleTimeString([], { hour12: false });
}
tickClock();
setInterval(tickClock, 1000);

const revealObserver = new IntersectionObserver((entries) => {
  entries.forEach((entry) => {
    if (entry.isIntersecting) {
      entry.target.classList.add("is-in");
      revealObserver.unobserve(entry.target);
    }
  });
}, { threshold: 0.12 });
document.querySelectorAll(".reveal").forEach((node) => revealObserver.observe(node));

/* ---- First pass: complete MRI sample, gate alive on load ---- */
referralEl.value = window.ScanGate.SAMPLES[0].text;
setActiveCard(queueCards[0]);
run();
