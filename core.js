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
 * and safe to book, and shows its evidence. It is a first-pass
 * completeness aid, not a clinical validation tool.
 */

const MODALITIES = {
  mri: ["mri", "magnetic resonance imaging", "magnetic resonance"],
  ct: ["cect", "ncct", "hrct", "computed tomography", "cat scan", "ct scan", "ct"],
  ultrasound: ["ultrasound", "usg", "sonography", "sonogram", "doppler"],
  xray: ["x-ray", "xray", "x ray", "radiograph", "cxr"],
  mammography: ["mammogram", "mammography"],
  dexa: ["dexa", "dxa", "bone densitometry"],
};

const BODY_PARTS = [
  "whole body", "brain", "head", "neck", "chest", "abdomen", "pelvis",
  "spine", "lumbar", "cervical", "knee", "shoulder", "hip", "ankle",
  "wrist", "liver", "kidney", "gallbladder", "breast", "thyroid",
  "prostate", "uterus", "ovary", "lung", "heart", "sinus", "orbit",
  "femur", "tibia", "humerus", "elbow", "foot", "hand",
];

/* Safety topics: terms that matter, and which modalities they gate. */
const SAFETY_TOPICS = [
  {
    id: "pregnancy",
    label: "Pregnancy status",
    presentTerms: ["pregnant", "pregnancy", "gestation", "trimester"],
    addressedTerms: ["lmp", "last menstrual period"],
    gates: ["ct", "xray", "mammography", "dexa"],
    flagWhenPresent: "Ionising-radiation exam requested and pregnancy is mentioned. Confirm status and justification before booking.",
    flagWhenMissing: "Pregnancy status is not stated for an ionising-radiation exam.",
  },
  {
    id: "contrast_allergy",
    label: "Contrast allergy",
    presentTerms: ["contrast allergy", "allergic to contrast", "reaction to contrast", "anaphylaxis", "allergy", "allergic"],
    addressedTerms: ["nkda", "nka", "no known drug allergy"],
    gates: ["ct", "mri"],
    needsContrast: true,
    flagWhenPresent: "Contrast allergy is mentioned. Confirm the agent and previous reaction severity before booking.",
    flagWhenMissing: "Contrast is requested but allergy history is not stated.",
  },
  {
    id: "renal",
    label: "Renal function",
    presentTerms: ["kidney failure", "renal failure", "renal impairment", "dialysis", "ckd"],
    addressedTerms: ["creatinine", "egfr", "renal function"],
    gates: ["ct", "mri"],
    needsContrast: true,
    flagWhenPresent: "Renal impairment is mentioned. Verify the latest creatinine or eGFR value before contrast.",
    flagWhenMissing: "Contrast is requested but renal function (creatinine or eGFR) is not stated.",
  },
  {
    id: "metal_implant",
    label: "Metal or implant",
    presentTerms: ["pacemaker", "implant", "metal", "stent", "clip", "cochlear", "prosthesis", "shrapnel", "icd", "aneurysm clip", "insulin pump"],
    addressedTerms: ["metal screening", "implant screening", "mri safety screening"],
    gates: ["mri"],
    flagWhenPresent: "Metal or an implant is mentioned for an MRI request. Device compatibility must be verified before booking.",
    flagWhenMissing: "MRI requested but metal or implant screening is not stated.",
  },
  {
    id: "metformin",
    label: "Metformin",
    presentTerms: ["metformin"],
    addressedTerms: [],
    gates: ["ct"],
    needsContrast: true,
    flagWhenPresent: "Metformin is mentioned with IV contrast. Follow the local hold or continue protocol.",
    flagWhenMissing: null,
  },
];

function normalise(text) {
  return " " + String(text || "").toLowerCase().replace(/\s+/g, " ") + " ";
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/*
 * Every occurrence of a term, matched on word boundaries. This is what
 * stops "exact" or "direct" from counting as a CT, and "relationship"
 * from counting as a hip. Spaces and hyphens inside a term are
 * interchangeable, so "CT-scan", "CT scan" and "x ray" all match.
 */
function findTerm(text, term) {
  const t = String(text || "").toLowerCase();
  const pattern = term.trim().split(/[\s-]+/).map(escapeRegExp).join("[\\s-]+");
  const re = new RegExp("(?<![a-z0-9])" + pattern + "(?![a-z0-9])", "g");
  const found = [];
  let match;
  while ((match = re.exec(t)) !== null) {
    found.push({ term, index: match.index, end: match.index + match[0].length, text: match[0] });
    if (match[0].length === 0) re.lastIndex += 1;
  }
  return found;
}

function findTerms(text, terms) {
  return terms.flatMap((term) => findTerm(text, term)).sort((a, b) => a.index - b.index);
}

function words(value) {
  return String(value || "").toLowerCase().match(/[a-z0-9]+/g) || [];
}

/* Text in the same clause as an occurrence: negation does not cross a
 * full stop, semicolon or comma into the next statement. */
function clauseBefore(text, index) {
  const before = String(text || "").toLowerCase().slice(0, index);
  const cut = Math.max(
    before.lastIndexOf("."), before.lastIndexOf(";"),
    before.lastIndexOf(","), before.lastIndexOf("\n")
  );
  return before.slice(cut + 1);
}

function clauseAfter(text, end) {
  const after = String(text || "").toLowerCase().slice(end);
  const stops = [".", ";", ",", "\n"].map((ch) => after.indexOf(ch)).filter((i) => i !== -1);
  return stops.length ? after.slice(0, Math.min(...stops)) : after;
}

const NEGATION_WORDS = ["no", "not", "never", "without", "denies", "denied", "nil", "none", "absent", "non"];
/* Words that may sit between a negation and the thing it negates:
 * "no known contrast allergy", "denies any metal implant". A content
 * word in between ("no fever and pacemaker") breaks the negation. */
const NEGATION_FILLER = [
  "known", "any", "history", "of", "evidence", "sign", "signs", "for",
  "previous", "prior", "a", "an", "the", "cardiac", "metal", "contrast",
  "drug", "documented", "reported", "current", "active", "iv", "implanted",
];

function negatedBefore(text, occurrence) {
  const before = clauseBefore(text, occurrence.index);
  if (/(^|[\s-])non-$/.test(before) || /(^|\s)non-$/.test(before)) return true;
  const tokens = words(before);
  for (let i = tokens.length - 1; i >= Math.max(0, tokens.length - 5); i -= 1) {
    if (!NEGATION_WORDS.includes(tokens[i])) continue;
    const between = tokens.slice(i + 1);
    if (between[0] === "only" || between[0] === "change") return false;
    if (between.every((word) => NEGATION_FILLER.includes(word))) return true;
  }
  if (tokens.slice(-3).join(" ") === "negative for") return true;
  return false;
}

function negatedAfter(text, occurrence) {
  const tokens = words(clauseAfter(text, occurrence.end)).slice(0, 4);
  if (!tokens.length) return false;
  if (["none", "nil", "absent", "negative", "denied", "no"].includes(tokens[0])) return true;
  if (tokens[0] === "test" && tokens[1] === "negative") return true;
  if (["none", "nil", "absent", "negative"].includes(tokens[1])) return true;
  if (tokens[0] === "not" && ["present", "fitted", "implanted", "applicable", "required", "needed", "planned"].includes(tokens[1])) return true;
  if (tokens[0] === "ruled" && tokens[1] === "out") return true;
  return false;
}

function unknownAround(text, occurrence) {
  const before = words(clauseBefore(text, occurrence.index)).slice(-4).join(" ");
  const after = words(clauseAfter(text, occurrence.end)).slice(0, 4).join(" ");
  const phrases = ["unknown", "unsure", "uncertain", "not known", "not stated", "not documented", "not ruled out", "status unknown", "not done", "not completed", "not performed", "pending"];
  return phrases.some((phrase) => before.includes(phrase) || after.includes(phrase));
}

function occurrenceState(text, occurrence) {
  if (unknownAround(text, occurrence)) return "unknown";
  if (negatedBefore(text, occurrence) || negatedAfter(text, occurrence)) return "negated";
  return "present";
}

/* True when `term` appears as a positive statement, not negated and
 * not merely marked unknown. */
function mentions(text, term) {
  return findTerm(text, term).some((occurrence) => occurrenceState(text, occurrence) === "present");
}

/*
 * Requested modality. Every modality mention is scored: a mention in a
 * "previous / compare" context is history, not the request, so
 * "previous MRI normal, now CT abdomen" is a CT. Request wording
 * ("referred for", "please do", "now") breaks ties, then earliest wins.
 */
function detectModality(text) {
  const t = String(text || "").toLowerCase();
  const candidates = [];
  for (const [modality, terms] of Object.entries(MODALITIES)) {
    for (const occurrence of findTerms(t, terms)) {
      const context = words(clauseBefore(t, occurrence.index)).slice(-6).join(" ");
      let score = 0;
      if (/\b(previous|prior|old|last|compare|comparison|compared|history)\b/.test(context)) score -= 10;
      if (/\b(request|requested|referred|referral|advised|book|booking|please|now|for|do|undergo|plan|planned)\b/.test(context)) score += 5;
      candidates.push({ modality, index: occurrence.index, score });
    }
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => b.score - a.score || a.index - b.index);
  return candidates[0].modality;
}

function modalityIndex(text, modality) {
  if (!modality) return -1;
  const found = findTerms(text, MODALITIES[modality]);
  return found.length ? found[0].index : -1;
}

/* Body part nearest the requested modality, so a prior exam's region
 * does not win over the region actually being requested. */
function detectBodyPart(text, modality) {
  const found = findTerms(text, BODY_PARTS);
  if (!found.length) return null;
  const at = modalityIndex(text, modality);
  if (at >= 0) {
    const after = found.filter((item) => item.index >= at);
    if (after.length) return after[0].term;
  }
  return found[0].term;
}

function detectAge(text) {
  const value = String(text || "");
  const match = value.match(/(\d{1,3})\s*[- ]?\s*(?:years?|yrs?|y\/o|year[- ]old|yo\b)/i)
    || value.match(/\bage[d]?\s*[:\-]?\s*(\d{1,3})\b/i)
    || value.match(/\b(\d{1,3})\s*\/\s*[mf]\b/i)
    || value.match(/\b(\d{1,3})\s*[mf]\b/i);
  if (!match) return null;
  const age = parseInt(match[1], 10);
  return age >= 0 && age <= 120 ? age : null;
}

function detectSex(text) {
  const value = String(text || "");
  if (/\b(female|woman|girl|lady)\b/i.test(value) || /\b\d{1,3}\s*\/\s*f\b/i.test(value) || /\b\d{1,3}\s*f\b/i.test(value)) return "female";
  if (/\b(male|man|boy|gentleman)\b/i.test(value) || /\b\d{1,3}\s*\/\s*m\b/i.test(value) || /\b\d{1,3}\s*m\b/i.test(value)) return "male";
  const t = normalise(value);
  if (/\b(she|her)\b/.test(t)) return "female";
  if (/\b(he|his)\b/.test(t)) return "male";
  return null;
}

function hasClinicalQuestion(text) {
  const cues = [
    "rule out", "r/o", "evaluate", "assess", "suspected", "query",
    "complains", "complaint", "pain", "swelling", "mass", "fever",
    "trauma", "follow up", "follow-up", "screening", "check for",
    "history of", "presented with", "diagnosed", "staging", "exclude",
  ];
  return cues.some((cue) => findTerm(text, cue).length > 0);
}

/*
 * Contrast is requested only when a contrast term is used as part of
 * the exam request. A mention inside an allergy history ("contrast
 * allergy: none") does not request contrast, and NCCT / non-contrast /
 * without contrast mean no contrast. "With and without contrast" and
 * "pre and post contrast" do request it.
 */
function detectContrast(text) {
  const t = String(text || "").toLowerCase();
  if (/\b(with and without|pre and post|pre- and post-)\s+contrast\b/.test(t)) return true;
  if (findTerm(t, "cect").length) return true;
  const terms = ["iv contrast", "with contrast", "contrast enhanced", "contrast-enhanced", "gadolinium", "contrast"];
  for (const occurrence of findTerms(t, terms)) {
    if (occurrenceState(t, occurrence) !== "present") continue;
    const around = words(clauseBefore(t, occurrence.index)).slice(-3)
      .concat(words(clauseAfter(t, occurrence.end)).slice(0, 3));
    if (around.some((word) => ["allergy", "allergic", "reaction", "anaphylaxis"].includes(word))) continue;
    return true;
  }
  return false;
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

/*
 * The classifier only speaks when the referral gives it something to
 * work with: at least two distinct words from its training vocabulary.
 * On an empty or near-empty referral the priors alone would produce a
 * confident-looking 33/33/33 split, which is not evidence of anything,
 * so the honest answer is that urgency was not estimated.
 */
const MIN_URGENCY_EVIDENCE_TOKENS = 2;

function classifyUrgency(text) {
  const tokens = tokenise(text);
  const evidenceTokens = [...new Set(tokens.filter((tok) => MODEL.vocab.has(tok)))];
  if (evidenceTokens.length < MIN_URGENCY_EVIDENCE_TOKENS) {
    return {
      label: null,
      confidence: null,
      probabilities: { urgent: null, priority: null, routine: null },
      estimated: false,
      evidenceTokens,
      reason: "Not estimated, insufficient referral information",
    };
  }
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
  return { label, confidence: probabilities[label], probabilities, estimated: true, evidenceTokens };
}

/* ---- Safety topic evaluation ---- */

/*
 * Returns present, addressed, unknown, missing or skip for one topic.
 * "Addressed" means the referral answers the question, including a
 * clear negative. "Unknown" means the referral says the answer is not
 * known, which is missing information, not a positive finding.
 */
function evaluateTopic(topic, raw, sex) {
  if (topic.id === "pregnancy" && sex === "male") return "skip";

  if (topic.id === "pregnancy") {
    if (/\b(pregnancy test|urine pregnancy|beta hcg|bhcg)\b[^.;,]{0,20}\bpositive\b/i.test(raw)) return "present";
    if (/\b(pregnancy test|urine pregnancy|beta hcg|bhcg)\b[^.;,]{0,20}\bnegative\b/i.test(raw)) return "addressed";
  }

  if (topic.id === "renal") {
    const abnormal = ["kidney failure", "renal failure", "renal impairment", "dialysis", "ckd",
      "raised creatinine", "high creatinine", "elevated creatinine", "creatinine raised",
      "creatinine high", "creatinine elevated", "low egfr", "egfr low"];
    if (abnormal.some((term) => mentions(raw, term))) return "present";
    const stated = findTerms(raw, topic.addressedTerms);
    if (stated.some((item) => occurrenceState(raw, item) === "unknown")) return "unknown";
    if (stated.length) return "addressed";
    return "missing";
  }

  if (topic.id === "contrast_allergy") {
    const specific = ["contrast allergy", "allergic to contrast", "reaction to contrast", "anaphylaxis"];
    if (specific.some((term) => mentions(raw, term))) return "present";
    const generic = findTerms(raw, ["allergy", "allergic"]);
    let sawUnknown = false;
    for (const item of generic) {
      const state = occurrenceState(raw, item);
      if (state === "unknown") sawUnknown = true;
      if (state !== "present") continue;
      const around = clauseBefore(raw, item.index) + " " + clauseAfter(raw, item.end);
      if (/\b(penicillin|sulfa|sulpha|food|latex|dust|pollen|nsaid|aspirin)\b/.test(around)
        && !/\bcontrast\b/.test(around)) return "addressed";
      return "present";
    }
    if (findTerms(raw, topic.addressedTerms).length) return "addressed";
    if (generic.some((item) => occurrenceState(raw, item) === "negated")) return "addressed";
    return sawUnknown ? "unknown" : "missing";
  }

  const addressedTerms = findTerms(raw, topic.addressedTerms || []);
  /* A present term inside an addressed phrase ("metal screening done")
   * is the screening question, not a positive finding. */
  const present = findTerms(raw, topic.presentTerms).filter((item) =>
    !addressedTerms.some((span) => item.index >= span.index && item.end <= span.end));
  if (present.some((item) => occurrenceState(raw, item) === "present")) return "present";
  if (addressedTerms.some((item) => occurrenceState(raw, item) !== "unknown")) return "addressed";
  if (present.some((item) => occurrenceState(raw, item) === "negated")) return "addressed";
  if (present.some((item) => occurrenceState(raw, item) === "unknown")) return "unknown";
  return "missing";
}

/* ---- Main analysis ---- */

function analyseReferral(text) {
  const raw = String(text || "").trim();
  const receipts = [];
  const flags = [];
  const missing = [];

  const modality = detectModality(raw);
  const bodyPart = detectBodyPart(raw, modality);
  const age = detectAge(raw);
  const sex = detectSex(raw);
  const contrast = detectContrast(raw);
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
    const state = evaluateTopic(topic, raw, sex);
    if (state === "skip") continue;
    if (state === "present") {
      flags.push({ id: topic.id, severity: "review", message: topic.flagWhenPresent });
      receipts.push({ check: topic.label, status: "flag", detail: topic.flagWhenPresent });
    } else if (state === "addressed") {
      receipts.push({ check: topic.label, status: "found", detail: "Addressed in the referral." });
    } else if (topic.flagWhenMissing) {
      const detail = state === "unknown"
        ? topic.label + " is stated as unknown. Confirm it before booking."
        : topic.flagWhenMissing;
      missing.push(topic.label);
      flags.push({ id: topic.id, severity: "missing", message: detail });
      receipts.push({ check: topic.label, status: "missing", detail });
    }
  }

  const urgency = classifyUrgency(raw);
  if (urgency.estimated) {
    receipts.push({
      check: "Urgency estimate",
      status: "found",
      detail: urgency.label + " (" + Math.round(urgency.confidence * 100) + "% model confidence)",
    });
  } else {
    receipts.push({
      check: "Urgency estimate",
      status: "not estimated",
      detail: urgency.reason,
    });
  }

  /* A not-estimated urgency is neither a pass nor a gap in the
   * referral itself, so it stays out of the completeness score. */
  const scoredReceipts = receipts.filter((r) => r.status !== "not estimated");
  const totalChecks = scoredReceipts.length;
  const passed = scoredReceipts.filter((r) => r.status === "found").length;
  const completeness = totalChecks ? Math.round((passed / totalChecks) * 100) : 0;

  let verdict = "READY";
  if (flags.some((f) => f.severity === "review")) verdict = "SAFETY_REVIEW";
  else if (missing.length > 0) verdict = "NEEDS_INFO";

  return {
    modality, bodyPart, age, sex, contrast, clinicalQuestion,
    urgency, completeness, verdict, missing, flags, receipts,
    preparation: preparationInstructions(modality, contrast, bodyPart),
  };
}

/*
 * General preparation information only. Instructions vary by exam,
 * body part and department protocol, so these lines never replace the
 * booking department's own instructions, and that is stated in both
 * languages. Ultrasound advice depends on the region: fasting for an
 * abdominal scan and a full bladder for a pelvic scan are different
 * exams, and neither applies to thyroid or breast scans.
 */
function preparationInstructions(modality, contrast, bodyPart) {
  const en = [];
  const ur = [];
  if (!modality) return { en, ur };
  const region = bodyPart || "";

  if (modality === "mri") {
    en.push("Remove all metal objects, jewellery, and hearing aids before entering the scanner room.");
    en.push("Tell the team about any implant, pacemaker, stent, pump, or metal injury, however old.");
    ur.push("Scanner room mein jaane se pehle tamam metal cheezein, zewar aur hearing aid utaar dein.");
    ur.push("Agar koi implant, pacemaker, stent, pump ya purani metal chot hai to team ko lazmi batayein.");
    if (contrast) {
      en.push("Contrast is planned: tell the team about any previous contrast reaction and bring recent kidney function reports if you have them.");
      ur.push("Contrast ka plan hai: pehle kabhi contrast se reaction hua ho to batayein, aur taaza kidney function report ho to saath layein.");
    }
  }
  if (modality === "ct" && contrast) {
    en.push("Contrast is planned: tell the team about any previous contrast reaction, kidney problems, and medicines such as metformin.");
    en.push("Bring your latest creatinine or eGFR report and a list of your medicines.");
    en.push("Fasting and hydration instructions vary by department and exam. Follow the instructions given at booking, and do not stop any medicine unless the department tells you to.");
    ur.push("Contrast ka plan hai: pehle contrast se reaction, gurday ka masla, ya metformin jaisi dawa ho to team ko batayein.");
    ur.push("Apni taaza creatinine ya eGFR report aur dawaion ki list saath layein.");
    ur.push("Khana peena rokne ki hidayat har department aur exam mein mukhtalif hoti hai. Booking par di gayi hidayat par amal karein, aur department ke kahe baghair koi dawa band na karein.");
  }
  if (modality === "ct" && !contrast) {
    en.push("No contrast is stated in this referral. Follow any preparation instructions given by the booking department.");
    ur.push("Is referral mein contrast nahi likha. Booking department jo tayyari ki hidayat de, usi par amal karein.");
  }
  if (modality === "ultrasound") {
    if (["abdomen", "liver", "gallbladder", "kidney"].includes(region)) {
      en.push("For an abdominal ultrasound, departments commonly ask for several hours of fasting. Follow the exact fasting time given at booking.");
      ur.push("Pait ke ultrasound ke liye aam tor par kuch ghante khana rokna hota hai. Booking par bataya gaya waqt hi follow karein.");
    } else if (["pelvis", "uterus", "ovary", "prostate"].includes(region)) {
      en.push("For a pelvic ultrasound, departments commonly ask for a comfortably full bladder. Follow the water and timing instructions given at booking.");
      ur.push("Pelvic ultrasound ke liye aam tor par bladder bhara rakhna hota hai. Paani aur waqt ki hidayat booking par di gayi hidayat ke mutabiq follow karein.");
    } else {
      en.push("No fasting or full-bladder preparation is stated here for this region. Follow any instructions given by the booking department.");
      ur.push("Is hisse ke ultrasound ke liye yahan khana rokne ya bladder bharne ki hidayat nahi di ja rahi. Booking department ki hidayat follow karein.");
    }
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
  en.push("This is general information only. The imaging department's own instructions come first.");
  ur.push("Ye sirf aam maloomat hai. Imaging department ki apni hidayat sab se pehle hai.");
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
