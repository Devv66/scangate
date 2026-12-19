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

test("words ending in ct do not count as a CT", () => {
  const r = analyseReferral(
    "45 year old female, exact location of pain, please direct for ultrasound pelvis, routine follow up."
  );
  assert.equal(r.modality, "ultrasound");
  assert.equal(r.verdict, "READY");
});

test("CT is detected with a hyphen or trailing punctuation", () => {
  assert.equal(analyseReferral("40 year old male, CT-scan chest, suspected mass.").modality, "ct");
  assert.equal(analyseReferral("40 year old male, chest pain, suspected mass, request: CT.").modality, "ct");
});

test("a previous exam does not override the requested modality", () => {
  const r = analyseReferral(
    "50 year old female, previous MRI brain normal. Now CT abdomen with contrast, " +
    "acute pain, suspected appendicitis. Not pregnant, no allergy, creatinine normal."
  );
  assert.equal(r.modality, "ct");
  assert.equal(r.bodyPart, "abdomen");
  assert.equal(r.verdict, "READY");
});

test("negation in a previous clause does not hide a pacemaker", () => {
  const r = analyseReferral(
    "60 year old male, MRI brain, headache, rule out bleed. No fever. Pacemaker implanted 2021."
  );
  assert.equal(r.verdict, "SAFETY_REVIEW");
  assert.ok(r.flags.some((f) => f.id === "metal_implant" && f.severity === "review"));
});

test("negating one topic does not negate the next topic", () => {
  const r = analyseReferral(
    "60 year old male, MRI brain, pain, rule out mass. No known allergy, pacemaker present."
  );
  assert.equal(r.verdict, "SAFETY_REVIEW");
});

test("postposed negatives count as addressed", () => {
  const ct = analyseReferral(
    "28 year old female, CT abdomen with contrast, pain, suspected appendicitis. " +
    "Pregnancy test negative. Allergy history: none. Creatinine normal."
  );
  assert.equal(ct.verdict, "READY");
  const mri = analyseReferral(
    "60 year old male, MRI brain, pain, rule out mass. Pacemaker: none. Metal implant absent."
  );
  assert.equal(mri.verdict, "READY");
});

test("pregnancy screening is not asked of a male patient", () => {
  const r = analyseReferral(
    "52 year old male, CT chest with contrast, suspected mass. No allergy. Creatinine normal."
  );
  assert.equal(r.verdict, "READY");
  assert.ok(!r.missing.includes("Pregnancy status"));
});

test("a stated normal creatinine is addressed, not a safety flag", () => {
  const r = analyseReferral(
    "52 year old female, CT chest with contrast, suspected mass. " +
    "Not pregnant. No allergy. Creatinine 0.9, normal."
  );
  assert.equal(r.verdict, "READY");
  assert.ok(!r.flags.some((f) => f.id === "renal"));
});

test("renal impairment still flags for review", () => {
  const r = analyseReferral(
    "52 year old female, CT chest with contrast, suspected mass. " +
    "Not pregnant. No allergy. On dialysis for CKD."
  );
  assert.equal(r.verdict, "SAFETY_REVIEW");
  assert.ok(r.flags.some((f) => f.id === "renal" && f.severity === "review"));
});

test("NKDA counts as allergy history", () => {
  const r = analyseReferral(
    "52 year old female, CT chest with contrast, suspected mass. Not pregnant. NKDA. eGFR 90."
  );
  assert.equal(r.verdict, "READY");
});

test("unknown safety answers are missing information, not positive findings", () => {
  const r = analyseReferral(
    "52 year old female, CT chest with contrast, suspected mass. " +
    "Not pregnant. Allergy unknown. Creatinine unknown."
  );
  assert.equal(r.verdict, "NEEDS_INFO");
  assert.ok(r.missing.includes("Contrast allergy"));
  assert.ok(r.missing.includes("Renal function"));
  assert.ok(!r.flags.some((f) => f.severity === "review"));
});

test("an allergy history alone does not request contrast", () => {
  const r = analyseReferral(
    "45 year old female, MRI brain, pain, rule out mass. Contrast allergy: none. No pacemaker."
  );
  assert.equal(r.contrast, false);
  assert.equal(r.verdict, "READY");
});

test("compact age and sex forms are read", () => {
  const a = analyseReferral("45F, ultrasound pelvis, pain, suspected cyst.");
  assert.equal(a.age, 45);
  assert.equal(a.sex, "female");
  const b = analyseReferral("45-year-old female, ultrasound pelvis, pain, suspected cyst.");
  assert.equal(b.age, 45);
  assert.equal(b.sex, "female");
});

test("body parts match on word boundaries", () => {
  const r = analyseReferral(
    "30 year old female, ultrasound thyroid, swelling, evaluate. Relationship noted."
  );
  assert.equal(r.bodyPart, "thyroid");
});

test("metal screening done is addressed, not done is missing", () => {
  const done = analyseReferral("60 year old male, MRI brain, pain, rule out mass. Metal screening done.");
  assert.equal(done.verdict, "READY");
  const notDone = analyseReferral("60 year old male, MRI brain, pain, rule out mass. Metal screening not done.");
  assert.equal(notDone.verdict, "NEEDS_INFO");
  assert.ok(notDone.missing.includes("Metal or implant"));
});

test("ultrasound preparation follows the body part", () => {
  const pelvis = analyseReferral("30 year old female, ultrasound pelvis, pain, suspected cyst.");
  assert.ok(pelvis.preparation.en.some((line) => line.includes("full bladder")));
  assert.ok(!pelvis.preparation.en.some((line) => line.includes("fasting")));
  const abdomen = analyseReferral("30 year old female, ultrasound abdomen, pain, evaluate gallbladder.");
  assert.ok(abdomen.preparation.en.some((line) => line.includes("fasting")));
  assert.ok(!abdomen.preparation.en.some((line) => line.includes("full bladder")));
  const thyroid = analyseReferral("30 year old female, ultrasound thyroid, swelling, evaluate.");
  assert.ok(!thyroid.preparation.en.some((line) => line.includes("full bladder")));
  assert.ok(thyroid.preparation.en.some((line) => line.includes("general information only")));
});

test("contrast CT preparation does not invent a universal fasting rule", () => {
  const r = analyseReferral(
    "52 year old female, CT chest with contrast, suspected mass. Not pregnant. No allergy. Creatinine normal."
  );
  assert.ok(!r.preparation.en.some((line) => /do not eat for 4 hours/i.test(line)));
  assert.ok(r.preparation.en.some((line) => line.includes("vary by department")));
  assert.ok(r.preparation.ur.some((line) => line.includes("aam maloomat")));
});

test("empty referral does not invent an urgency estimate", () => {
  for (const text of ["", "   \n  "]) {
    const r = analyseReferral(text);
    assert.equal(r.urgency.estimated, false);
    assert.equal(r.urgency.label, null);
    assert.equal(r.urgency.confidence, null);
    assert.deepEqual(r.urgency.probabilities, { urgent: null, priority: null, routine: null });
    const receipt = r.receipts.find((item) => item.check === "Urgency estimate");
    assert.equal(receipt.status, "not estimated");
    assert.equal(receipt.detail, "Not estimated, insufficient referral information");
    assert.equal(r.completeness, 0);
  }
  assert.equal(classifyUrgency("").estimated, false);
});

test("very little referral information is not enough to estimate urgency", () => {
  for (const text of ["CT", "pain", "hello", "45 year old female, MRI brain"]) {
    const r = analyseReferral(text);
    assert.equal(r.urgency.estimated, false, text);
    assert.equal(r.urgency.label, null, text);
    const receipt = r.receipts.find((item) => item.check === "Urgency estimate");
    assert.equal(receipt.status, "not estimated", text);
  }
});

test("enough clinical language still produces an urgency estimate", () => {
  const r = analyseReferral(SAMPLES[1].text);
  assert.equal(r.urgency.estimated, true);
  assert.equal(r.urgency.label, "urgent");
  const receipt = r.receipts.find((item) => item.check === "Urgency estimate");
  assert.equal(receipt.status, "found");
  for (const sample of SAMPLES) {
    assert.equal(analyseReferral(sample.text).urgency.estimated, true, sample.name);
  }
  /* A complete referral whose wording the small model does not know
   * stays READY, and the abstention does not dent completeness. */
  const unknown = analyseReferral(
    "30 year old female, ultrasound thyroid, swelling, evaluate."
  );
  assert.equal(unknown.urgency.estimated, false);
  assert.equal(unknown.verdict, "READY");
  assert.equal(unknown.completeness, 100);
});
