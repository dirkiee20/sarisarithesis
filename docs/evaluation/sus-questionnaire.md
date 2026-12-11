# System Usability Scale (SUS)

The SUS (Brooke, 1996) is a 10-item questionnaire, free to use, that gives
one usability score from 0 to 100. Give it right after the respondent
finishes the tasks in [task-tests.md](task-tests.md), and ask about the app
they used (owner app or cashier app). Use a separate form per app.

The Filipino wording is a translation made for this study. Have it checked
by a language teacher before use, and say so in the methodology chapter.

## Form

Respondent no.: ______  App: ☐ Owner app ☐ Cashier app  Date: __________

Encircle one: 1 = Strongly disagree, 5 = Strongly agree
(1 = Lubos na hindi sang-ayon, 5 = Lubos na sang-ayon)

| # | Statement | 1 | 2 | 3 | 4 | 5 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | I think that I would like to use this app frequently.<br>*Sa tingin ko, gugustuhin kong gamitin nang madalas ang app na ito.* | ○ | ○ | ○ | ○ | ○ |
| 2 | I found the app unnecessarily complex.<br>*Masyadong komplikado ang app nang hindi naman kailangan.* | ○ | ○ | ○ | ○ | ○ |
| 3 | I thought the app was easy to use.<br>*Madaling gamitin ang app.* | ○ | ○ | ○ | ○ | ○ |
| 4 | I think that I would need the support of a technical person to be able to use this app.<br>*Kakailanganin ko ang tulong ng taong marunong sa teknolohiya para magamit ang app na ito.* | ○ | ○ | ○ | ○ | ○ |
| 5 | I found the various functions in this app were well integrated.<br>*Maayos na magkakaugnay ang iba't ibang bahagi ng app.* | ○ | ○ | ○ | ○ | ○ |
| 6 | I thought there was too much inconsistency in this app.<br>*Maraming bahagi ng app ang hindi magkakatugma.* | ○ | ○ | ○ | ○ | ○ |
| 7 | I would imagine that most people would learn to use this app very quickly.<br>*Sa tingin ko, mabilis matututunan ng karamihan ang app na ito.* | ○ | ○ | ○ | ○ | ○ |
| 8 | I found the app very cumbersome to use.<br>*Napakahirap at nakakaabala gamitin ang app.* | ○ | ○ | ○ | ○ | ○ |
| 9 | I felt very confident using the app.<br>*Kumpiyansa ako habang ginagamit ang app.* | ○ | ○ | ○ | ○ | ○ |
| 10 | I needed to learn a lot of things before I could get going with this app.<br>*Marami akong kinailangang matutunan bago ko magamit ang app.* | ○ | ○ | ○ | ○ | ○ |

## Scoring

For each respondent:

1. Odd items (1, 3, 5, 7, 9): score − 1.
2. Even items (2, 4, 6, 8, 10): 5 − score.
3. Add the ten results (0 to 40) and multiply by 2.5. The result is 0 to 100.

Example: answers 4, 2, 5, 1, 4, 2, 4, 2, 4, 2
→ odd: 3 + 4 + 3 + 3 + 3 = 16, even: 3 + 4 + 3 + 3 + 3 = 16
→ (16 + 16) × 2.5 = **80**.

Report the mean SUS score per app and per user group, with the standard
deviation and the number of respondents.

Spreadsheet formula, with answers in B2:K2:

```
=((B2-1)+(5-C2)+(D2-1)+(5-E2)+(F2-1)+(5-G2)+(H2-1)+(5-I2)+(J2-1)+(5-K2))*2.5
```

## Interpreting the score

| SUS score (approximate band) | Adjective rating |
| --- | --- |
| 85 and above | Excellent |
| 72 to 84 | Good |
| 68 | Average: the mean across hundreds of studies (Sauro & Lewis) |
| 51 to 71 | OK |
| below 51 | Poor |

Bands follow the adjective scale of Bangor et al. (2009), rounded.

A score above 68 is above average. A suitable target to state in the
objectives is a mean of at least 68 for each app.

## References

- Brooke, J. (1996). SUS: A "quick and dirty" usability scale. In *Usability Evaluation in Industry*. Taylor & Francis.
- Bangor, A., Kortum, P., & Miller, J. (2009). Determining what individual SUS scores mean: Adding an adjective rating scale. *Journal of Usability Studies, 4*(3), 114–123.
- Sauro, J., & Lewis, J. R. (2016). *Quantifying the User Experience* (2nd ed.). Morgan Kaufmann.
