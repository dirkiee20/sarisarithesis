# ISO/IEC 25010 software quality checklist

For IT experts (teachers, developers, IT staff). Each item is rated after
the evaluator has used the apps and the admin site, or watched a
demonstration. The **Evidence** column tells the evaluator what to look at.

Rating: 5 = Excellent, 4 = Very good, 3 = Good, 2 = Fair, 1 = Poor

Evaluator no.: ______  Position: ____________________  Date: __________

## 1. Functional suitability

| # | Item | Evidence | Rating |
| --- | --- | --- | --- |
| 1.1 | The system covers selling, stock, utang, shifts, reports, staff and billing for a sari-sari store. | Cashier app, owner app, admin site | |
| 1.2 | Totals, change, VAT and stock counts are computed correctly. | Sell and restock, then compare with reports | |
| 1.3 | Plan limits and billing rules are applied as stated. | [plans-and-billing-rules.md](plans-and-billing-rules.md); automated billing tests | |

## 2. Performance efficiency

| # | Item | Evidence | Rating |
| --- | --- | --- | --- |
| 2.1 | Recording a sale feels instant, also without internet. | Sales are saved on the phone first | |
| 2.2 | Changes from one phone show on the others in the branch within seconds. | Sell on one phone, watch stock on another | |
| 2.3 | The apps run smoothly on a low-cost Android phone. | Test on an entry-level phone | |

## 3. Compatibility

| # | Item | Evidence | Rating |
| --- | --- | --- | --- |
| 3.1 | Several phones in one branch work on the same stock without overwriting each other. | Offline-sync tests; two phones selling the last item | |
| 3.2 | The apps, website and admin site share one server and stay consistent. | Change a price in the owner app, check the cashier app | |

## 4. Usability

| # | Item | Evidence | Rating |
| --- | --- | --- | --- |
| 4.1 | Screens use plain words a store owner understands. | Walk through the apps | |
| 4.2 | A new user can do common tasks without training. | [task-tests.md](task-tests.md) results | |
| 4.3 | Error messages say what went wrong and what to do. | Wrong password, plan limit, suspended store | |
| 4.4 | Text and buttons are readable and easy to tap. | Use on a phone | |

## 5. Reliability

| # | Item | Evidence | Rating |
| --- | --- | --- | --- |
| 5.1 | No sale is lost when the internet drops or a phone is offline for a day. | Airplane-mode test (task C5) | |
| 5.2 | Sending the same change twice does not count it twice. | Automated test "retries are not double-counted" | |
| 5.3 | The cashier app keeps selling while the store is suspended. | Rule B3 | |

## 6. Security

| # | Item | Evidence | Rating |
| --- | --- | --- | --- |
| 6.1 | Each role can do only what it is allowed. | [roles-and-permissions.md](roles-and-permissions.md); role tests | |
| 6.2 | Passwords are stored hashed; reset links work once and expire. | bcrypt hashing; reset-link test | |
| 6.3 | One store cannot see another store's data. | Every query is filtered by the store | |
| 6.4 | Signing up for a paid plan cannot unlock it without a confirmed payment. | Paid sign-up test (`billing.test.js`) | |
| 6.5 | Payments unlock a plan only after an admin confirms them. | Manual verification | |

## 7. Maintainability

| # | Item | Evidence | Rating |
| --- | --- | --- | --- |
| 7.1 | Plans and billing rules are defined in one place. | `config/plans.js`, `config/policies.js` | |
| 7.2 | Automated tests check the main rules on every change. | `npm test`, GitHub Actions | |
| 7.3 | The code is organized by app and by feature. | Repository structure | |

## 8. Portability

| # | Item | Evidence | Rating |
| --- | --- | --- | --- |
| 8.1 | The apps install from an APK on Android phones and tablets. | Website download center | |
| 8.2 | The server and websites deploy to a cloud host from the repository. | Railway deployment | |

## Interpreting the ratings

Compute the mean of each characteristic and the overall mean.

| Mean | Interpretation |
| --- | --- |
| 4.21 – 5.00 | Excellent |
| 3.41 – 4.20 | Very good |
| 2.61 – 3.40 | Good |
| 1.81 – 2.60 | Fair |
| 1.00 – 1.80 | Poor |

Reference: ISO/IEC 25010:2011, *Systems and software engineering — Systems and
software Quality Requirements and Evaluation (SQuaRE) — System and software
quality models*.
