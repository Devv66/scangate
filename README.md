# ScanGate

- Live: https://scangate-one.vercel.app/
- Devpost: https://devpost.com/software/scangate-z07svl
- Demo video: https://youtu.be/s-i7rX9tN9Y
- 30/30 core tests passing
- Intake board preview: https://scangate-one.vercel.app/dashboard.html (simulated demonstration data, labelled on the page)
- No account or signup: sample referrals load in one click and referral text never leaves the browser

ScanGate checks medical imaging referrals for completeness and safety before booking, and shows an evidence receipt for every decision it makes.

A referral that is missing pregnancy status, contrast allergy, renal function, or implant screening can delay a scan, waste a slot, or put a patient at risk. Booking desks catch these gaps by reading every referral by hand. ScanGate does the first pass in the browser, in under a second, and explains itself.

## What it does

Paste a referral and ScanGate returns:

- A verdict: `READY`, `NEEDS_INFO`, or `SAFETY_REVIEW`
- A completeness score with the exact list of missing information
- Safety flags, for example a pacemaker mentioned on an MRI request, or pregnancy mentioned on a CT request
- An urgency estimate (urgent, priority, routine) with model probabilities, or a clear "not estimated" when the referral carries too little information to judge
- An evidence receipt table: every check, its status, and the reason
- Patient preparation instructions in English and Roman Urdu

## How the AI works

ScanGate runs entirely on-device. No referral text is sent to a server, which matters for patient privacy and for clinics with poor connectivity.

1. **Field extraction with negation handling.** Modality, body part, age, sex, contrast, and the clinical question are extracted from free text on word boundaries, so "exact" and "direct" do not count as a CT and "relationship" does not count as a hip. A previous exam mentioned for comparison does not override the requested modality. Negation is clause-aware: "no pacemaker" counts as screened and "pacemaker implanted 2021" counts as a flag, while a negation in an earlier sentence ("No fever. Pacemaker implanted.") does not hide the finding. Postposed negatives ("pregnancy test negative", "pacemaker: none") count as addressed, and answers stated as unknown are reported as missing information rather than positive findings.
2. **Urgency classification.** A multinomial Naive Bayes classifier, implemented from scratch in `core.js`, is trained in the browser on a small labelled phrase set and estimates whether the referral language reads as urgent, priority, or routine. Probabilities are shown, not hidden. When the referral contains fewer than two words the model knows, it abstains and reports that urgency was not estimated for lack of information, instead of printing a meaningless even split.
3. **Deterministic safety rules.** Modality-specific gates decide which safety topics apply: pregnancy for ionising-radiation exams (not asked when the patient is stated to be male), allergy and renal function when contrast is requested, metal and implants for MRI, metformin with IV contrast. A stated normal creatinine or eGFR counts as addressed; dialysis, CKD, or a raised creatinine flags for review. An allergy history on its own does not count as a contrast request. Rules are auditable, and each one writes a receipt.

Patient preparation lines follow the modality and body part: abdominal and pelvic ultrasound advice are not mixed together, and no universal fasting rule is asserted for contrast CT, because fasting and hydration instructions vary by department and exam. The preparation text states in both languages that it is general information and the imaging department's own instructions come first.

ScanGate never diagnoses and never books anything. It prepares a referral for a qualified professional, who makes the final decision. The urgency model is trained on a small phrase set and is a triage aid, not a clinical instrument; this limitation is stated in the app.

## Measured check (not a clinical claim)

`node eval.js` runs 20 hand-labelled referral cases written by the author
(7 READY, 7 NEEDS_INFO, 6 SAFETY_REVIEW), including hard cases: negation in
an earlier clause, unknown answers, metformin with IV contrast, and a
previous exam that must not override the requested modality. Result:
20/20 verdicts
matched the labels. This measures only that the rule engine behaves as
specified on those cases. It is not clinical validation, not accuracy on real
referrals, and no patient or booking-desk testing has been done yet.

## Limitations

- This is a text completeness checker. It has not been clinically validated, and no claim of clinical accuracy is made.
- Extraction is rule-based English free text. Abbreviations, spellings, and phrasings outside the rule set can be missed or misread, which is why every decision carries a receipt a human can audit.
- Safety gates check whether a topic is stated, negated, unknown, or missing. They do not judge whether a stated value is clinically acceptable.
- Preparation lines are general information only, not department protocol.

## Interface, privacy, and security

The interface is organised as the gate a referral passes through: a referral queue (sample referrals plus paste-your-own), a safety gate that writes an evidence receipt per check, and a readiness verdict chamber with a completeness gauge, urgency probabilities, missing information, and safety flags. Analysis runs live as you type, on the device only. The animated scanner gantry mirrors the current verdict state, and preparation instructions switch between English and Roman Urdu.

Privacy is enforced by architecture, not by promise:

- No server, no account, no storage, no cookies, no analytics, and no external fonts or assets. Referral text is rendered with `textContent`, never `innerHTML`, so pasted text cannot inject markup.
- A strict Content Security Policy (`default-src 'self'`, `connect-src 'none'`, `object-src 'none'`) ships both as a meta tag and as response headers in `vercel.json`, together with `X-Content-Type-Options: nosniff`, frame denial, `Referrer-Policy: no-referrer`, and a locked-down Permissions Policy. The page cannot make network calls even if it wanted to.
- The Clear data button wipes the referral and every rendered result immediately. Nothing is persisted, so closing the tab leaves nothing behind.

## Run it

Open `index.html` in any browser. There is no build step and no dependency.

Run the tests with Node:

```bash
node --test tests/core.test.js
```

## Project layout

- `core.js` - extraction, Naive Bayes classifier, safety rules, preparation instructions. Works in the browser and in Node.
- `app.js` - interface wiring: live analysis, queue, verdict chamber, clear-data wipe, copy/print summary.
- `index.html`, `styles.css` - the page and its design system.
- `vercel.json` - security response headers (CSP, nosniff, frame denial, referrer and permissions policies).
- `eval.js` - 20 hand-labelled rule-check cases (`node eval.js`)
- `dashboard.html`, `dashboard.css`, `dashboard.js` - simulated intake board preview, demonstration data only
- `tests/core.test.js` - 30 tests covering verdicts, CT detection, negation scope, safety edge cases, preparation instructions, and the classifier.

## Built by

Dev Notex, BS Medical Imaging Technology student, Dera Ghazi Khan, Pakistan. Built for SLAY HACKS 2026.
