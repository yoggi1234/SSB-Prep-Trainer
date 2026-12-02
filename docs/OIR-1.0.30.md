# OIR for 1.0.30 — question bank, format and free links

Prepared 2026-12-01. Nothing here is in the app yet.

## 1. The question bank (original, in the repo)

- `data/oir.json`: **430 questions, 11 verbal types**, 40 of each (30 analogies):
  number series, letter series, coding-decoding, odd one out, directions, ranking,
  alphabet positions, clock angles, changed symbols (BODMAS), blood relations, word analogy.
- Made by `tools/make-oir.js` from rules (fixed seed, so the same command writes the same bank).
  Nothing is copied from books, coaching sites or past papers, so the app can be sold with it.
- `tools/check-oir.js` solves **400 of the 430** questions again from their text alone and checks that
  the answer is at the marked place among 4 different options. Result: 400 of 400 matched.
  **The 30 analogies are not checked**: they are hand-written, and their wrong options are random words,
  so some may be weak or have two possible answers. A person must read them before they ship.
  The checker knows only a few rules per type, so other questions may also have a second valid answer.
  Two kinds of bad question were found and removed while building (the second by reading samples):
  - an odd-one-out with two possible answers ("88, 42, 66, 33": 42 is the only non-multiple of 11,
    and 33 is the only odd number);
  - symbol questions where the signs kept their own meaning.
- `node tools/make-oir.js --per 80` makes a bigger bank.
- **Not done yet:** non-verbal questions (figure series, mirror and water images, embedded figures,
  pattern completion, paper folding). They need drawn pictures; a rule-made SVG generator is the next step.
  The only openly licensed figure set found is the Open Matrices Item Bank (https://osf.io/4km79/,
  said to be GPLv3, copyleft: check the licence before bundling anything).

## 2. The real OIR test (approximate: sources differ and there is no official page)

- Day 1 of SSB, before the PPDT: two booklets, one after the other.
- About 40–55 questions per booklet, about 17–20 minutes each (≈ 15–20 seconds a question).
- No negative marking. Graded 1 (best) to 5 and combined with PPDT for screening.
- A short practice set comes first.
- Sources: ssbcrackexams.com (complete guide; "OIR test in a nutshell"), ncaacademy.com (OIR complete guide),
  pw.live (what is OIR test).

**Suggested app mode:** "OIR booklet": 40 mixed questions, 20 minutes, no negative marking. Show the
score, the time per question, and each explanation at the end. "Mock SSB Day" uses two booklets.

## 3. Free practice links (link only: these sites are copyrighted)

To show under "Practice from the web" (Owner desk → links, kind "Other" or a new "OIR"):

| Label | Link |
| --- | --- |
| How the OIR works | https://ssbcrackexams.com/complete-guide-on-how-to-prepare-for-officers-intelligence-rating-oir-test-in-ssb-interview/ |
| OIR question types explained | https://ncaacademy.com/ssb-oir-test-complete-guide/ |
| Timed 20-question OIR quiz | https://defencedirecteducation.com/2021/09/05/important-ssb-oir-test-online/ |
| Second timed OIR quiz | https://defencedirecteducation.com/2021/09/13/free-ssb-oir-test-quiz-online-2 |
| Verbal reasoning topic drills | https://www.indiabix.com/verbal-reasoning/questions-and-answers/ |
| Non-verbal reasoning topic drills | https://www.indiabix.com/non-verbal-reasoning/questions-and-answers/ |
| Video: solved OIR practice set | https://www.youtube.com/watch?v=iRfeMude3fw |
| Video: chapter-wise OIR solutions | https://www.youtube.com/watch?v=bsZ88UXb8k8 |

Checked 2026-12-01: the articles and quizzes opened without login; for the videos only the title and
channel were checked, and the IndiaBix answers (shown on click) were not opened. Left out:
- Testbook: free mock needs sign-up.
- ssbinterviewtips.in: did not load.
- ICAR: academic use only.
- A PDF-only set.

Recheck the videos now and then.
