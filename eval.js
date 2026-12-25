"use strict";
/*
 * Hand-labelled rule-check evaluation for ScanGate.
 * These 12 cases were written and labelled by the author to check that the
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
