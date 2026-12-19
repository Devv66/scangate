# ScanGate

ScanGate checks medical imaging referrals for completeness and safety before booking, and shows an evidence receipt for every decision it makes.

A referral that is missing pregnancy status, contrast allergy, renal function, or implant screening can delay a scan, waste a slot, or put a patient at risk. Booking desks catch these gaps by reading every referral by hand. ScanGate does the first pass in the browser, in under a second, and explains itself.

## What it does

Paste a referral and ScanGate returns:

- A verdict: `READY`, `NEEDS_INFO`, or `SAFETY_REVIEW`
- A completeness score with the exact list of missing information
- Safety flags, for example a pacemaker mentioned on an MRI request, or pregnancy mentioned on a CT request
- An urgency estimate (urgent, priority, routine) with model probabilities
- An evidence receipt table: every check, its status, and the reason
- Patient preparation instructions in English and Roman Urdu

## How the AI works

ScanGate runs entirely on-device. No referral text is sent to a server, which matters for patient privacy and for clinics with poor connectivity.

1. **Field extraction with negation handling.** Modality, body part, age, sex, contrast, and the clinical question are extracted from free text. Negation is handled explicitly: "no pacemaker" counts as screened, "pacemaker implanted 2021" counts as a flag.
2. **Urgency classification.** A multinomial Naive Bayes classifier, implemented from scratch in `core.js`, is trained in the browser on a small labelled phrase set and estimates whether the referral language reads as urgent, priority, or routine. Probabilities are shown, not hidden.
3. **Deterministic safety rules.** Modality-specific gates decide which safety topics apply: pregnancy for ionising-radiation exams, allergy and renal function when contrast is requested, metal and implants for MRI, metformin with IV contrast. Rules are auditable, and each one writes a receipt.

ScanGate never diagnoses and never books anything. It prepares a referral for a qualified professional, who makes the final decision. The urgency model is trained on a small phrase set and is a triage aid, not a clinical instrument; this limitation is stated in the app.

## Run it

Open `index.html` in any browser. There is no build step and no dependency.

Run the tests with Node:

```bash
node --test tests/core.test.js
```

## Project layout

- `core.js` - extraction, Naive Bayes classifier, safety rules, preparation instructions. Works in the browser and in Node.
- `app.js` - interface wiring.
- `index.html`, `styles.css` - the page.
- `tests/core.test.js` - 10 tests covering verdicts, negation, safety flags, and the classifier.

## Built by

Dev Notex, BS Medical Imaging Technology student, Dera Ghazi Khan, Pakistan. Built for SLAY HACKS 2026.
