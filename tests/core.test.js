"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { analyseReferral, classifyUrgency, mentions, SAMPLES } = require("../core.js");

test("complete MRI referral is READY with high completeness", () => {
  const r = analyseReferral(SAMPLES[0].text);
  assert.equal(r.modality, "mri");
  assert.equal(r.verdict, "READY");
  assert.equal(r.missing.length, 0);
  assert.ok(r.completeness >= 90, "completeness " + r.completeness);
});

test("incomplete contrast CT needs info and lists safety gaps", () => {
  const r = analyseReferral(SAMPLES[1].text);
  assert.equal(r.modality, "ct");
  assert.equal(r.contrast, true);
  assert.equal(r.verdict, "NEEDS_INFO");
  assert.ok(r.missing.includes("Patient age"));
  assert.ok(r.missing.includes("Contrast allergy"));
  assert.ok(r.missing.includes("Renal function"));
  assert.ok(r.missing.includes("Pregnancy status"));
});

test("MRI with pacemaker triggers SAFETY_REVIEW", () => {
  const r = analyseReferral(SAMPLES[2].text);
  assert.equal(r.verdict, "SAFETY_REVIEW");
  assert.ok(r.flags.some((f) => f.id === "metal_implant" && f.severity === "review"));
});

test("negated safety statements count as addressed, not flagged", () => {
  const r = analyseReferral(
    "52 year old male, CT chest with contrast, suspected mass, weight loss. " +
    "No known allergy. Creatinine normal last week. Not pregnant is not applicable, male patient."
  );
  assert.ok(!r.flags.some((f) => f.id === "contrast_allergy" && f.severity === "review"));
  assert.ok(!r.missing.includes("Contrast allergy"));
  assert.ok(!r.missing.includes("Renal function"));
});

test("mentions respects negation", () => {
  assert.equal(mentions("no pacemaker fitted", "pacemaker"), false);
  assert.equal(mentions("pacemaker fitted in 2021", "pacemaker"), true);
  assert.equal(mentions("not pregnant", "pregnant"), false);
});

test("urgency classifier separates urgent from routine language", () => {
  const urgent = classifyUrgency("sudden severe headache vomiting acute stroke weakness emergency");
  const routine = classifyUrgency("annual screening routine follow up stable chronic mild pain");
  assert.equal(urgent.label, "urgent");
  assert.equal(routine.label, "routine");
  assert.ok(urgent.confidence > 0.5);
  assert.ok(routine.confidence > 0.5);
});

test("empty referral does not crash and needs info", () => {
  const r = analyseReferral("");
  assert.equal(r.verdict, "NEEDS_INFO");
  assert.equal(r.modality, null);
  assert.ok(r.missing.length >= 4);
});

test("preparation instructions exist in English and Roman Urdu for MRI", () => {
  const r = analyseReferral(SAMPLES[0].text);
  assert.ok(r.preparation.en.length >= 2);
  assert.ok(r.preparation.ur.length >= 2);
});

test("every receipt has a check, status and detail", () => {
  for (const sample of SAMPLES) {
    const r = analyseReferral(sample.text);
    assert.ok(r.receipts.length >= 5);
    for (const receipt of r.receipts) {
      assert.ok(receipt.check && receipt.status && receipt.detail);
    }
  }
});

test("pregnancy mentioned with CT is flagged for review", () => {
  const r = analyseReferral(
    "28 year old female, CT abdomen with contrast, acute abdomen pain, " +
    "suspected appendicitis. Pregnant, first trimester. No allergy. Creatinine normal."
  );
  assert.equal(r.verdict, "SAFETY_REVIEW");
  assert.ok(r.flags.some((f) => f.id === "pregnancy"));
});
