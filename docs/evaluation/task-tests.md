# Task-based usability test

Each respondent does short, realistic tasks on a test store while an observer
records whether they finished, how long it took and what went wrong. This
shows *where* the apps are hard to use; the SUS shows *how usable* they feel
overall.

## Setup

- A test store on the live system, with 10 to 15 products, one branch and
  one cashier account. Do not use a real store.
- The test phone has the app installed and is signed in (except task C1 and O1).
- A stopwatch, this sheet, and a consent form.
- Turn on airplane mode only when a task says so.

## Script to read to the respondent

> "We are testing the app, not you. There are no wrong answers. Please do
> each task the way you would in your store and say what you are thinking.
> Tell me when you think you are done. If you get stuck, you can say 'I give up'."

Do not help during a task. If the respondent asks, say "What would you try?".
Help only after they give up, and record it as *not completed*.

## Cashier app tasks (cashiers and managers)

| ID | Task given to the respondent | Done when | Target time |
| --- | --- | --- | --- |
| C1 | Sign in with the account on this card. | Home screen is shown | 1 min |
| C2 | Start your shift with ₱500 in the drawer. | Shift shows as open | 1 min |
| C3 | A customer buys 2 Lucky Me Pancit Canton and 1 Coke 1L, paying ₱150. Record the sale. | Sale saved, change shown correctly | 2 min |
| C4 | Aling Rosa takes 1 kilo of rice on credit (utang). Record it. | Credit entry saved under her name | 2 min |
| C5 | Turn on airplane mode. Sell 1 bar of Safeguard. Turn airplane mode off. | Sale saved offline and synced after | 2 min |
| C6 | Add a new product, "Kopiko Blanca", ₱8, 20 pieces. | Product appears with stock 20 | 2 min |
| C7 | End your shift. | Shift closed with summary | 1 min |

## Owner app tasks (store owners)

| ID | Task given to the respondent | Done when | Target time |
| --- | --- | --- | --- |
| O1 | Sign in with the owner account. | Dashboard is shown | 1 min |
| O2 | How much did the store sell today? Tell me the amount. | Correct total said | 1 min |
| O3 | Which product sells the most this week? | Correct product said | 1 min |
| O4 | Change the price of Coke 1L to ₱70. | New price saved | 2 min |
| O5 | Who owes the store money, and how much in total? | Correct name(s) and total said | 2 min |
| O6 | Add a cashier named "Juan" to the store. | Staff account created | 3 min |
| O7 | Your plan is due. Find how to pay and where to enter the GCash reference. | Payment screen with reference field reached | 2 min |

## What to record

For every task:

- **Completion:** 1 = completed without help, 0 = not completed or needed help.
- **Time** in seconds, from reading the task to "I'm done".
- **Errors:** wrong taps that needed going back, wrong values entered.
- **Notes:** where they hesitated, what they said.

## Recording sheet

Respondent no.: ______  Role: ☐ Owner ☐ Manager ☐ Cashier  Phone model: __________

| Task | Completed (1/0) | Time (s) | Errors | Notes |
| --- | --- | --- | --- | --- |
| C1 / O1 | | | | |
| C2 / O2 | | | | |
| C3 / O3 | | | | |
| C4 / O4 | | | | |
| C5 / O5 | | | | |
| C6 / O6 | | | | |
| C7 / O7 | | | | |

## Measures to report

| Measure | Formula | Suggested target |
| --- | --- | --- |
| Task completion rate | completed tasks ÷ attempted tasks × 100 | 78% or more (Sauro's average for task tests) |
| Time on task | mean seconds per task | within the target time above |
| Error rate | errors ÷ attempted tasks | below 1 per task |
| Tasks within target time | tasks done in time ÷ attempted × 100 | 80% or more |

List every task with a completion rate under 80% as a usability problem,
with what was observed and the change made because of it.
