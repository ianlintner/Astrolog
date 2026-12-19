# AS-POLISH:1 — 20-seed balance tables (before / after)

Generated with `playCharter(seed, policy, charter)` from `scripts/sim.mjs`.
`Day 1` is `netDailyIncome` on the starter package. Before = `a0fa11b`, after = this branch.

| seed | Day 1 before | Day 1 after | standard greedy before | standard greedy after | express greedy before | express greedy after |
| ---: | ---: | ---: | :--- | :--- | :--- | :--- |
| 1 | 5500 | 4450 | won d109 cr1512500 | lost d121 cr1469050 | lost d101 cr949600 | lost d101 cr703450 |
| 2 | 600 | 4500 | lost d121 cr1621100 | won d109 cr1701300 | lost d101 cr635400 | lost d101 cr1057900 |
| 3 | -1650 | 4350 | won d118 cr1545950 | won d109 cr1639250 | lost d101 cr654750 | lost d101 cr997550 |
| 4 | -1300 | 4450 | won d115 cr1537000 | won d97 cr1522100 | lost d101 cr709400 | lost d101 cr1471800 |
| 5 | -2650 | 4500 | lost d121 cr903750 | lost d121 cr1571300 | lost d101 cr513350 | lost d101 cr621000 |
| 6 | -1950 | 4450 | lost d121 cr803900 | lost d121 cr1378200 | lost d101 cr505300 | lost d101 cr587200 |
| 7 | 3550 | 4400 | won d109 cr1598600 | won d109 cr1546750 | lost d101 cr988800 | lost d101 cr948350 |
| 8 | 7200 | 4450 | won d91 cr1667800 | won d103 cr1524200 | won d97 cr2030500 | lost d101 cr1160100 |
| 9 | 5000 | 4450 | won d103 cr1572600 | won d109 cr1639400 | lost d101 cr1204200 | lost d101 cr1018700 |
| 10 | -2200 | 4450 | won d118 cr1515300 | won d97 cr1571200 | lost d101 cr711800 | lost d101 cr1507300 |
| 11 | -1400 | 4450 | won d115 cr1525350 | won d109 cr1501850 | lost d101 cr681900 | lost d101 cr882850 |
| 12 | -2350 | 4500 | won d106 cr1554800 | won d97 cr1705300 | lost d101 cr1063800 | lost d101 cr1662600 |
| 13 | -2100 | 4450 | lost d121 cr717600 | won d112 cr1505800 | lost d101 cr239000 | lost d101 cr820800 |
| 14 | 400 | 4500 | lost d121 cr954000 | lost d121 cr1414200 | lost d101 cr494300 | lost d101 cr623200 |
| 15 | 1000 | 4500 | won d109 cr1648800 | won d109 cr1512650 | lost d101 cr1021100 | lost d101 cr895750 |
| 16 | 6300 | 4500 | won d103 cr1735100 | won d106 cr1573600 | lost d101 cr1356800 | lost d101 cr1130300 |
| 17 | 12000 | 4500 | won d100 cr1595300 | won d112 cr1581800 | lost d101 cr1420150 | lost d101 cr913150 |
| 18 | 8450 | 4350 | won d85 cr1586200 | won d91 cr1595900 | won d94 cr2121600 | won d100 cr2123500 |
| 19 | 8550 | 4400 | won d97 cr1598700 | won d109 cr1550000 | lost d101 cr1536200 | lost d101 cr929300 |
| 20 | -750 | 4450 | lost d121 cr1486200 | won d118 cr1555550 | lost d101 cr568600 | lost d101 cr734650 |

## Band summaries

- Before: standard idle 0%, greedy 70% (14/20), earliest day 109, median 107.5; express idle 0%, greedy 10% (2/20), earliest day 94.5.
- After: standard idle 0%, greedy 80% (16/20), earliest day 97, median 109; express idle 0%, greedy 5% (1/20), earliest day 100.
- `CHECK_BANDS` and `EXPRESS_BANDS` are unchanged; `npm run sim:check` reports CHECK OK.

Starter-route calibration: the old rule took the first profitable hyperlane pair, so 11/20 seeds started negative. The new rule keeps the same RNG call sequence and chooses the highest-net 1-hop pair whose net/day is at least the two freighters' upkeep and no more than upkeep + 4 500 cr (the band-calibrated cap; without it an idle player coasts to victory).
