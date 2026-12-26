# Jam the swarm: 16 drones that navigate without GPS

**[Open it in your browser](https://emmett-smith.github.io/jam-the-swarm/web/)**. Nothing to install.

Sixteen drones fly a canyon. You jam their GPS, or feed them a fake one, and watch whether they still know where they are. Two swarms fly the same attack side by side: purple drones each on their own, teal drones measuring the distance to each other and tracking all 16 positions in one Kalman filter. Switch on the ground map and the teal swarm also reads the shape of the land below.

Open [web/index.html](web/index.html) in a browser. No install, works offline.

![A fake GPS signal caught by the ground map](screenshots/caught.png)

## Result

3,500 flights on random seeds never used while tuning: 100 for each number. The attack lasts 60 seconds. This is the average position error when it ends.

| Attack | Each drone alone | Naive sharing | Careful sharing | One shared filter | Shared filter + map |
| --- | ---: | ---: | ---: | ---: | ---: |
| None | 0.9 m | 94 m | 0.9 m | **0.3 m** | **0.3 m** |
| All 16 jammed | 34 m | 94 m | 34 m | 8.5 m | **4.9 m** |
| 12 of 16 jammed | 25 m | 93 m | 2.4 m | 0.6 m | **0.5 m** |
| 4 of 16 fed a fake | 19 m | 93 m | 16 m | **0.4 m** | **0.4 m** |
| 10 of 16 fed a fake | 45 m | 93 m | 43 m | 1.7 m | **0.6 m** |
| All 16 fed the same fake | 72 m | 93 m | 72 m | 66 m | **5.3 m** |
| All 16, very slow fake (0.2 m/s) | 12 m | 93 m | 12 m | 12 m | **6.5 m** |

- The map version exposed a fake sent to everyone in 100 of 100 flights, typically 13 seconds in. The very slow fake was exposed in 99 of 100, typically after 38 seconds.
- False alarms: none in 100 flights with no attack. In 2 of the 100 fully jammed flights it raised one after real GPS came back.
- With everyone jammed or fooled, about half the drones are still more than 5 m off. The map limits the drift but does not replace GPS.
- Naive sharing is worse than not sharing, even with no attack. Drones count each other's evidence twice, become sure of a wrong answer, and then reject good GPS.

![Results in the page](screenshots/results.png)

![Jammed with no map: both swarms drift, and the shaded shapes show how unsure the filter is](screenshots/jammed.png)

## How it works

1. **Flight** (`web/sim.js`): drones follow a route through the canyon in gusty wind, steering on where they *think* they are. A bad enough estimate flies a drone into rock.
2. **Each drone alone**: a motion sensor adds up accelerations between GPS fixes. Its small steady error grows into a large position error once GPS is gone.
3. **One shared filter**: 144 numbers, nine per drone (position, speed, motion sensor error). It keeps the full 144 by 144 table of how the errors are linked, so one drone with good GPS holds its neighbors in place. A GPS fix that disagrees with it is ignored.
4. **Ground map**: a downward radar gives height above the ground. On a slope, a mismatch with the stored map says which way the drone has slid. The stored map is deliberately wrong by a few meters.
5. **Second opinion**: another filter uses everything except GPS. If the two disagree by more than the second could plausibly be wrong, GPS is lying to the whole swarm. The swarm drops GPS and continues from the second filter.

Two cheaper ways to share are included for comparison. *Naive* sharing treats a neighbor's estimate as independent evidence. *Careful* sharing (covariance intersection) assumes the two may contain the same mistake.

## What went wrong along the way

- Distances alone cannot reveal a fake sent to everyone. The whole swarm slides together and every distance still matches. That is why the map and the second filter exist.
- Telling the filter its radio distances were as good as their data sheet (0.2 m) made one practice flight diverge. Assuming 0.3 m covers the occasional long echo.
- Adding map readings to the main filter was not enough to catch a slow fake. GPS won by sheer number of precise readings, so the check needed a filter that never sees GPS.

## Limits

- Simulation only, with an invented canyon and round-number sensors. Nothing here was flown.
- The shared filter needs every reading in one place, and the radio links are assumed to survive the jamming.
- The map helps only where the ground has shape. Over flat land it would add nothing.
- Drones are drawn about eight times life size.

## Run it

```bash
node --test tests/test.js
node montecarlo.js 1001 100 > flights.jsonl   # every final flight; about 40 minutes on one core
node build_results.js flights.jsonl           # rebuilds the results table in the page
```

Needs Node 18 or later and nothing else. The [test plan](PROTOCOL.md) was fixed before the final flights. `web/three.js` is [three.js](https://threejs.org) (MIT license); the typeface is Archivo (SIL Open Font License). Built with AI assistance.
