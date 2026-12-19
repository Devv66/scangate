"use strict";

const referralEl = document.getElementById("referral");
const resultEl = document.getElementById("result");
const samplesEl = document.getElementById("samples");

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

window.ScanGate.SAMPLES.forEach((sample) => {
  const button = el("button", "", sample.name);
  button.type = "button";
  button.addEventListener("click", () => {
    referralEl.value = sample.text;
    run();
  });
  samplesEl.appendChild(button);
});

function fillList(id, items, emptyText) {
  const list = document.getElementById(id);
  list.replaceChildren();
  if (!items.length) {
    list.appendChild(el("li", "none", emptyText));
    return;
  }
  items.forEach((item) => list.appendChild(el("li", "", item)));
}

function run() {
  const result = window.ScanGate.analyseReferral(referralEl.value);
  resultEl.hidden = false;

  const verdictEl = document.getElementById("verdict");
  verdictEl.textContent = result.verdict.replace("_", " ");
  verdictEl.className = "verdict " + (
    result.verdict === "READY" ? "ready" :
    result.verdict === "SAFETY_REVIEW" ? "safety" : "needs"
  );
  document.getElementById("score").textContent = result.completeness + "%";

  const facts = document.getElementById("facts");
  facts.replaceChildren();
  const factData = [
    ["Modality", result.modality ? result.modality.toUpperCase() : "not stated"],
    ["Body part", result.bodyPart || "not stated"],
    ["Age", result.age !== null ? result.age + " years" : "not stated"],
    ["Sex", result.sex || "not stated"],
    ["Contrast", result.contrast ? "requested" : "not requested"],
  ];
  factData.forEach(([label, value]) => {
    const fact = el("span", "fact");
    fact.appendChild(el("b", "", label + ": "));
    fact.appendChild(document.createTextNode(value));
    facts.appendChild(fact);
  });

  const urgencyEl = document.getElementById("urgency");
  urgencyEl.replaceChildren();
  ["urgent", "priority", "routine"].forEach((label) => {
    const pct = Math.round((result.urgency.probabilities[label] || 0) * 100);
    const row = el("div", "bar-row");
    row.appendChild(el("span", "", label));
    const track = el("div", "bar-track");
    const fill = el("div", "bar-fill " + label);
    fill.style.width = pct + "%";
    track.appendChild(fill);
    row.appendChild(track);
    row.appendChild(el("span", "", pct + "%"));
    urgencyEl.appendChild(row);
  });

  fillList("missing", result.missing, "Nothing missing. The referral is complete.");
  fillList("flags", result.flags.map((f) => f.message), "No safety flags.");

  const tbody = document.getElementById("receipts");
  tbody.replaceChildren();
  result.receipts.forEach((receipt) => {
    const row = document.createElement("tr");
    row.appendChild(el("td", "", receipt.check));
    const statusCell = el("td");
    statusCell.appendChild(el("span", "status " + receipt.status, receipt.status));
    row.appendChild(statusCell);
    row.appendChild(el("td", "", receipt.detail));
    tbody.appendChild(row);
  });

  fillList("prep-en", result.preparation.en, "Select a modality to see preparation steps.");
  fillList("prep-ur", result.preparation.ur, "Modality likhein to tayyari ke steps yahan ayenge.");

  resultEl.scrollIntoView({ behavior: "smooth", block: "start" });
}

document.getElementById("analyse").addEventListener("click", run);
referralEl.value = window.ScanGate.SAMPLES[0].text;
run();
