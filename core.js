"use strict";
/*
 * ScanGate core engine.
 * On-device, zero-dependency analysis of medical imaging referrals.
 * Three layers:
 *   1. Field extraction with negation handling.
 *   2. A multinomial Naive Bayes classifier (trained below on a small
 *      labelled phrase set) that estimates referral urgency.
 *   3. A deterministic safety and completeness rule set that produces
 *      an auditable receipt for every decision.
 * ScanGate never diagnoses. It checks whether a referral is complete
 * and safe to book, and shows its evidence.
 */

const MODALITIES = {
  mri: ["mri", "magnetic resonance"],
  ct: ["ct scan", "ct ", "computed tomography", "hrct", "cect", "ncct"],
  ultrasound: ["ultrasound", "usg", "sonography", "doppler"],
  xray: ["x-ray", "xray", "x ray", "radiograph"],
  mammography: ["mammogram", "mammography"],
  dexa: ["dexa", "bone densitometry"],
};

const BODY_PARTS = [
  "brain", "head", "neck", "chest", "abdomen", "pelvis", "spine",
  "lumbar", "cervical", "knee", "shoulder", "hip", "ankle", "wrist",
  "liver", "kidney", "gallbladder", "breast", "thyroid", "prostate",
  "uterus", "ovary", "lung", "heart", "sinus", "orbit", "femur",
  "tibia", "humerus", "elbow", "foot", "hand", "whole body",
];

const CONTRAST_TERMS = ["contrast", "cect", "gadolinium", "iv contrast", "with contrast"];

/* Safety topics: terms that matter, and which modalities they gate. */
const SAFETY_TOPICS = [
  {
    id: "pregnancy",
    label: "Pregnancy status",
    terms: ["pregnant", "pregnancy", "lmp", "gestation", "trimester"],
    gates: ["ct", "xray", "mammography", "dexa"],
    flagWhenPresent: "Ionising-radiation exam requested and pregnancy is mentioned. Confirm status and justification before booking.",
    flagWhenMissing: "Pregnancy status is not stated for an ionising-radiation exam.",
  },
  {
    id: "contrast_allergy",
    label: "Contrast allergy",
    terms: ["allergy", "allergic", "anaphylaxis", "reaction to contrast"],
    gates: ["ct", "mri"],
    needsContrast: true,
    flagWhenPresent: "Contrast allergy is mentioned. Confirm the agent and previous reaction severity before booking.",
    flagWhenMissing: "Contrast is requested but allergy history is not stated.",
  },
  {
    id: "renal",
    label: "Renal function",
    terms: ["creatinine", "egfr", "renal", "kidney failure", "dialysis", "ckd"],
    gates: ["ct", "mri"],
    needsContrast: true,
    flagWhenPresent: "Renal function is mentioned. Verify the latest creatinine or eGFR value before contrast.",
    flagWhenMissing: "Contrast is requested but renal function (creatinine or eGFR) is not stated.",
  },
  {
    id: "metal_implant",
    label: "Metal or implant",
    terms: ["pacemaker", "implant", "metal", "stent", "clip", "cochlear", "prosthesis", "shrapnel", "icd"],
    gates: ["mri"],
    flagWhenPresent: "Metal or an implant is mentioned for an MRI request. Device compatibility must be verified before booking.",
    flagWhenMissing: "MRI requested but metal or implant screening is not stated.",
  },
  {
    id: "metformin",
    label: "Metformin",
    terms: ["metformin"],
    gates: ["ct"],
    needsContrast: true,
    flagWhenPresent: "Metformin is mentioned with IV contrast. Follow the local hold or continue protocol.",
    flagWhenMissing: null,
  },
];

const NEGATIONS = ["no ", "not ", "non-", "denies", "denied", "negative for", "nil", "none", "without", "nkda", "no known"];

function normalise(text) {
  return " " + String(text || "").toLowerCase().replace(/\s+/g, " ") + " ";
}

/* True when `term` appears and is not negated in the few words before it. */
function mentions(text, term) {
  const t = normalise(text);
  let idx = t.indexOf(term);
  while (idx !== -1) {
    const windowBefore = t.slice(Math.max(0, idx - 28), idx);
    const negated = NEGATIONS.some((n) => windowBefore.includes(n));
    if (!negated) return true;
    idx = t.indexOf(term, idx + term.length);
  }
  return false;
}

/* True when the topic is addressed at all, including a clear negative. */
function addressed(text, terms) {
  const t = normalise(text);
  return terms.some((term) => t.includes(term));
}

function detectModality(text) {
  const t = normalise(text);
  for (const [modality, terms] of Object.entries(MODALITIES)) {
    if (terms.some((term) => t.includes(term))) return modality;
  }
  return null;
}

function detectBodyPart(text) {
  const t = normalise(text);
  const found = BODY_PARTS.filter((part) => t.includes(part));
  return found.length ? found[0] : null;
}

function detectAge(text) {
  const m = String(text || "").match(/(\d{1,3})\s*(?:years?|yrs?|y\/o|year old|yo\b)/i)
    || String(text || "").match(/\bage[d]?\s*[:\-]?\s*(\d{1,3})\b/i);
  if (!m) return null;
  const age = parseInt(m[1], 10);
  return age >= 0 && age <= 120 ? age : null;
}

function detectSex(text) {
  const t = normalise(text);
  if (/\b(female|woman|girl|lady|she|her)\b/.test(t)) return "female";
  if (/\b(male|man|boy|gentleman|he|his)\b/.test(t)) return "male";
  return null;
}

function hasClinicalQuestion(text) {
  const t = normalise(text);
  const cues = [
    "rule out", "r/o", "evaluate", "assess", "suspected", "query",
    "complains", "complaint", "pain", "swelling", "mass", "fever",
    "trauma", "follow up", "follow-up", "screening", "check for",
    "history of", "presented with", "diagnosed", "staging", "exclude",
  ];
  return cues.some((cue) => t.includes(cue));
}

/* ---- Multinomial Naive Bayes urgency classifier ---- */

const TRAINING = {
  urgent: [
    "sudden severe headache worst ever vomiting",
    "acute stroke symptoms facial droop weakness",
    "major trauma road traffic accident unstable",
    "severe chest pain breathless emergency",
    "acute abdomen rigid guarding suspected perforation",
    "unconscious head injury bleeding",
    "sudden vision loss painful red eye",
    "septic fever hypotension urgent source",
    "acute limb ischemia pale pulseless",
    "status epilepticus ongoing seizure",
  ],
  priority: [
    "suspected malignancy weight loss mass",
    "persistent pain worsening over weeks",
    "new lump enlarging evaluate soon",
    "blood in urine hematuria investigation",
    "progressive weakness numbness spine",
    "unexplained fever two weeks",
    "suspected infection collection abscess",
    "fracture follow up displacement check",
    "abnormal screening recall assessment",
    "rising tumor marker restaging",
  ],
  routine: [
    "annual screening check up",
    "chronic mild knee pain osteoarthritis",
    "routine follow up stable condition",
    "health check executive panel",
    "long standing back pain review",
    "baseline scan before treatment planning elective",
    "surveillance scan six monthly stable",
    "mild symptoms reassurance scan",
    "pre employment medical imaging",
    "routine antenatal growth scan scheduled",
  ],
};

function tokenise(text) {
  return normalise(text).replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 2);
}

function trainNaiveBayes(training) {
  const classes = Object.keys(training);
  const vocab = new Set();
  const counts = {};
  const totals = {};
  for (const cls of classes) {
    counts[cls] = {};
    totals[cls] = 0;
    for (const doc of training[cls]) {
      for (const tok of tokenise(doc)) {
        vocab.add(tok);
        counts[cls][tok] = (counts[cls][tok] || 0) + 1;
        totals[cls] += 1;
      }
    }
  }
  return { classes, vocab, counts, totals, docCounts: classes.map((c) => training[c].length) };
}

const MODEL = trainNaiveBayes(TRAINING);

function classifyUrgency(text) {
  const tokens = tokenise(text);
  const totalDocs = MODEL.docCounts.reduce((a, b) => a + b, 0);
  const logScores = {};
  MODEL.classes.forEach((cls, i) => {
    let score = Math.log(MODEL.docCounts[i] / totalDocs);
    for (const tok of tokens) {
      const count = MODEL.counts[cls][tok] || 0;
      score += Math.log((count + 1) / (MODEL.totals[cls] + MODEL.vocab.size));
    }
    logScores[cls] = score;
  });
  const max = Math.max(...Object.values(logScores));
  const exps = {};
  let sum = 0;
  for (const cls of MODEL.classes) {
    exps[cls] = Math.exp(logScores[cls] - max);
    sum += exps[cls];
  }
  const probabilities = {};
  for (const cls of MODEL.classes) probabilities[cls] = exps[cls] / sum;
  const label = MODEL.classes.reduce((a, b) => (probabilities[a] >= probabilities[b] ? a : b));
  return { label, confidence: probabilities[label], probabilities };
}

/* ---- Main analysis ---- */

function analyseReferral(text) {
  const raw = String(text || "").trim();
  const receipts = [];
  const flags = [];
  const missing = [];

  const modality = detectModality(raw);
  const bodyPart = detectBodyPart(raw);
  const age = detectAge(raw);
  const sex = detectSex(raw);
  const contrast = CONTRAST_TERMS.some((term) => mentions(raw, term));
  const clinicalQuestion = hasClinicalQuestion(raw);

  if (modality) receipts.push({ check: "Modality", status: "found", detail: modality.toUpperCase() });
  else { missing.push("Imaging modality (MRI, CT, ultrasound, X-ray)"); receipts.push({ check: "Modality", status: "missing", detail: "No modality named in the referral." }); }

  if (bodyPart) receipts.push({ check: "Body part", status: "found", detail: bodyPart });
  else { missing.push("Body part or region"); receipts.push({ check: "Body part", status: "missing", detail: "No anatomical region named." }); }

  if (clinicalQuestion) receipts.push({ check: "Clinical question", status: "found", detail: "Indication or symptom stated." });
  else { missing.push("Clinical question or indication"); receipts.push({ check: "Clinical question", status: "missing", detail: "No indication, symptom, or question stated." }); }

  if (age !== null) receipts.push({ check: "Age", status: "found", detail: String(age) + " years" });
  else { missing.push("Patient age"); receipts.push({ check: "Age", status: "missing", detail: "Age not stated." }); }

  if (sex) receipts.push({ check: "Sex", status: "found", detail: sex });
  else { missing.push("Patient sex"); receipts.push({ check: "Sex", status: "missing", detail: "Sex not stated." }); }

  if (contrast) receipts.push({ check: "Contrast", status: "found", detail: "Contrast requested." });

  for (const topic of SAFETY_TOPICS) {
    if (!modality || !topic.gates.includes(modality)) continue;
    if (topic.needsContrast && !contrast) continue;
    const present = topic.terms.some((term) => mentions(raw, term));
    const covered = addressed(raw, topic.terms);
    if (present) {
      flags.push({ id: topic.id, severity: "review", message: topic.flagWhenPresent });
      receipts.push({ check: topic.label, status: "flag", detail: topic.flagWhenPresent });
    } else if (covered) {
      receipts.push({ check: topic.label, status: "found", detail: "Addressed with a negative statement." });
    } else if (topic.flagWhenMissing) {
      missing.push(topic.label);
      flags.push({ id: topic.id, severity: "missing", message: topic.flagWhenMissing });
      receipts.push({ check: topic.label, status: "missing", detail: topic.flagWhenMissing });
    }
  }

  const urgency = classifyUrgency(raw);
  receipts.push({
    check: "Urgency estimate",
    status: "found",
    detail: urgency.label + " (" + Math.round(urgency.confidence * 100) + "% model confidence)",
  });

  const totalChecks = receipts.length;
  const passed = receipts.filter((r) => r.status === "found").length;
  const completeness = totalChecks ? Math.round((passed / totalChecks) * 100) : 0;

  let verdict = "READY";
  if (flags.some((f) => f.severity === "review")) verdict = "SAFETY_REVIEW";
  else if (missing.length > 0) verdict = "NEEDS_INFO";

  return {
    modality, bodyPart, age, sex, contrast, clinicalQuestion,
    urgency, completeness, verdict, missing, flags, receipts,
    preparation: preparationInstructions(modality, contrast),
  };
}

function preparationInstructions(modality, contrast) {
  const en = [];
  const ur = [];
  if (!modality) return { en, ur };
  if (modality === "mri") {
    en.push("Remove all metal objects, jewellery, and hearing aids before entering the scanner room.");
    en.push("Tell the team about any implant, pacemaker, stent, or metal injury, however old.");
    ur.push("Scanner room mein jaane se pehle tamam metal cheezein, zewar aur hearing aid utaar dein.");
    ur.push("Agar koi implant, pacemaker, stent ya purani metal chot hai to team ko lazmi batayein.");
  }
  if (modality === "ct" && contrast) {
    en.push("Do not eat for 4 hours before a contrast CT. Water is allowed unless told otherwise.");
    en.push("Bring your latest creatinine or eGFR report and a list of your medicines.");
    ur.push("Contrast CT se 4 ghante pehle khana na khayein. Paani pi sakte hain jab tak mana na kiya jaye.");
    ur.push("Apni taaza creatinine ya eGFR report aur dawaion ki list saath layein.");
  }
  if (modality === "ultrasound") {
    en.push("For an abdominal ultrasound, fast for 6 hours before the scan.");
    ur.push("Pait ke ultrasound ke liye scan se 6 ghante pehle khana na khayein.");
    en.push("For a pelvic ultrasound, drink water and keep a full bladder unless told otherwise.");
    ur.push("Pelvic ultrasound ke liye paani pi kar bladder bhara rakhein, jab tak mana na kiya jaye.");
  }
  if (modality === "mammography") {
    en.push("Do not apply deodorant, powder, or lotion on the day of the mammogram.");
    ur.push("Mammogram wale din deodorant, powder ya lotion na lagayein.");
  }
  if (modality === "xray" || modality === "dexa") {
    en.push("Wear clothing without metal buttons or zips over the area being imaged.");
    ur.push("Jis hisse ki tasveer leni hai wahan metal button ya zip wale kapre na pehnein.");
  }
  en.push("Bring previous imaging reports and films for comparison.");
  ur.push("Pichli imaging reports aur films muqable ke liye saath layein.");
  return { en, ur };
}

const SAMPLES = [
  {
    name: "Complete MRI referral",
    text: "45 year old female, MRI lumbar spine without contrast. Chronic lower back pain with left leg numbness, rule out disc prolapse. No pacemaker, no metal implant, no known allergy. Not pregnant.",
  },
  {
    name: "Incomplete CT referral",
    text: "CT abdomen with contrast. Pain. Please do urgent.",
  },
  {
    name: "MRI with pacemaker",
    text: "68 year old male, MRI brain. Sudden severe headache and vomiting since morning, rule out bleed. Pacemaker implanted 2021. No known contrast allergy.",
  },
  {
    name: "Routine ultrasound",
    text: "30 year old female, ultrasound pelvis. Routine follow up, stable ovarian cyst, annual screening review. LMP 2 weeks ago, not pregnant.",
  },
];

const api = { analyseReferral, classifyUrgency, detectModality, mentions, SAMPLES };
if (typeof module !== "undefined" && module.exports) module.exports = api;
if (typeof window !== "undefined") window.ScanGate = api;
