# Evaluation kit

Material for testing and evaluating RetailPro with real users and for the
defense panel. Everything here matches the system as built; the rules are
enforced by the server and checked by the automated tests.

| File | Use it for |
| --- | --- |
| [System architecture](../system-architecture.md) | Applications, APIs, AI, database and tenant boundaries |
| [roles-and-permissions.md](roles-and-permissions.md) | Access for the owner, manager, cashier and inventory staff |
| [plans-and-billing-rules.md](plans-and-billing-rules.md) | Plan limits, late-payment rules, and why payments are verified by hand |
| [task-tests.md](task-tests.md) | Task-based usability test: script, tasks, and recording sheet |
| [sus-questionnaire.md](sus-questionnaire.md) | System Usability Scale form (English and Filipino) and scoring |
| [iso25010-checklist.md](iso25010-checklist.md) | Software quality evaluation by ISO/IEC 25010 characteristic |
| [automated-tests.md](automated-tests.md) | What the automated tests prove and how to run them |

## Suggested order for each respondent

1. Consent and a short profile (role, age range, years running a store, phone use).
2. Task-based test ([task-tests.md](task-tests.md)) on a test store.
3. SUS questionnaire right after the tasks.
4. Short interview: what was hard, what they would change.

IT experts (teachers, developers) also fill in the ISO/IEC 25010 checklist.

## Sample size

Five users per role find most usability problems in a task test (Nielsen).
For the SUS score and ISO ratings, aim for at least 30 respondents in total,
for example 15 store owners, 10 cashiers and 5 IT experts.
