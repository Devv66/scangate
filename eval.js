"use strict";
/*
 * Hand-labelled rule-check evaluation for ScanGate.
 * These 20 cases were written and labelled by the author to check that the
 * rule engine behaves as specified. This is not clinical validation and
 * says nothing about accuracy on real referrals.
 * Run: node eval.js
 */
const { analyseReferral } = require("./core.js");

const CASES = [
  ["READY", "MRI lumbar spine, 38 year old male, chronic back pain, rule out disc prolapse. No pacemaker, no metal implant."],
  ["READY", "Ultrasound abdomen, 52 year old female, right upper quadrant pain, rule out gallstones."],
  ["READY", "CT chest with contrast, 60 year old male, suspected mass. No contrast allergy. Creatinine normal."],
  ["NEEDS_INFO", "CT abdomen with contrast for pain."],
  ["NEEDS_INFO", "MRI knee, knee pain since fall."],
  ["NEEDS_INFO", "X-ray chest, cough."],
  ["NEEDS_INFO", ""],
  ["SAFETY_REVIEW", "MRI brain, 70 year old female, headache. Pacemaker implanted 2021."],
  ["SAFETY_REVIEW", "CT pelvis with contrast, 29 year old female, abdominal pain. Pregnant, 12 weeks. No allergy. Creatinine normal."],
  ["SAFETY_REVIEW", "CT abdomen with IV contrast, 65 year old male, pain. Contrast allergy: rash. Creatinine normal."],
  ["SAFETY_REVIEW", "CT abdomen with contrast, 58 year old female, pain. No allergy. On dialysis."],
  ["NEEDS_INFO", "MRI shoulder, 44 year old female, shoulder pain, rule out tear. Pregnancy status unknown."],
  // Hard cases: negation in an earlier clause must not hide a finding,
  // unknown answers count as missing, a previous exam does not override
  // the requested modality, metformin with IV contrast flags for review.
  ["SAFETY_REVIEW", "MRI brain, 45 year old female, headache. No fever. Pacemaker implanted."],
  ["SAFETY_REVIEW", "CT abdomen with contrast, 50 year old male, pain. No contrast allergy. eGFR normal. On metformin."],
  ["READY", "Ultrasound pelvis, 30 year old female, pelvic pain, rule out cyst. Pregnancy test negative."],
  ["READY", "X-ray hand, 25 year old male, injury after fall, rule out fracture."],
  ["NEEDS_INFO", "MRI cervical spine, 60 year old male, neck pain. Metal implant status unknown."],
  ["READY", "MRI knee, 33 year old male, locking, rule out meniscal tear. No implant, no pacemaker."],
  ["NEEDS_INFO", "CT chest with contrast, 48 year old female, cough. Allergy unknown. Creatinine normal."],
  ["READY", "Ultrasound abdomen, 40 year old male, pain. Previous CT showed stone, now rule out gallstones."],
];

let passed = 0;
for (const [expected, text] of CASES) {
  const result = analyseReferral(text);
  const ok = result.verdict === expected;
  if (ok) passed += 1;
  console.log(
    (ok ? "PASS" : "FAIL") + " expected " + expected + ", got " + result.verdict +
    " (" + result.completeness + "% complete)"
  );
}
console.log(passed + "/" + CASES.length + " labelled cases matched");
if (passed !== CASES.length) process.exitCode = 1;
