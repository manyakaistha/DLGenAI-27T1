# Native course content migration

The current site content lives in `public/content/site.yaml`. This file carries the course guidance natively as structured content rather than linking to source pages. The migration source was the official course repository at commit `7e1af3b2db950cb30449eb47982cb76400418cb9`.

## Source mapping

| Official source | Native destination |
|---|---|
| `index.md` | `course.overview` |
| `registration.md` | `course.registration`, `course.guidelines` |
| `grading.md` | `course.grading` |
| `viva.md` | `course.viva` |
| `faq.md` | `faqs` |
| `_data/term.yml` | Current-term resource and form slots; values requiring confirmation remain empty or pending |
| `milestones.md` | Not migrated: its milestone titles, dates, and project topic were term-specific. The site retains its five existing generic milestone records. |

## Pending term-specific fields

The competition, forms, orientation recording, registration slides, repository guide, report template, and evaluation policy URLs are blank in `resources`. 27T1 notebook and W&B naming suffixes, administrator identity, cutoff score, report page limit, grading applicability, milestone assessment details, eligibility-policy confirmation, dates, and viva window are explicitly pending confirmation. No source placeholder or previous-term value was used as a current-term value.

## Content retained from published guidance

The native course object includes individual project expectations; Kaggle, GitHub, and W&B setup; baseline submission and private notebook access; repository README/folder expectations; training in Kaggle or Colab with Kaggle Hub inference; Form 1 and the at-least-two-milestones eligibility rule; published grading components and weights (30/5/15/40/10 plus optional 5); reproducibility; report structure and published page guidance; L1/L2 viva preparation; model critique; and general FAQs. Published weights and policy are marked as requiring 27T1 confirmation.

The old milestone plan, old dates, cohort deadline table, term code, Kaggle administrator, score cutoff, and source/archive URLs were excluded. Existing site identity, navigation, announcements, five milestone titles, and design studies were preserved.
