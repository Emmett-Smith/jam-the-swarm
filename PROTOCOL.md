# Test plan, fixed before the final flights (Dec 25, 2026)

Settings were chosen on practice flights with seeds 1 to 8 only. Final flights use seeds 1001 to 1100, once, with nothing changed afterward.

**Flight.** 16 drones fly a canyon at 14 m/s for 120 seconds. The attack runs from second 40 to second 100. Position error is measured at second 100 and again at second 120.

**Attacks.** None; all jammed; 12 of 16 jammed; 4, 10, or all 16 fed a fake position that walks away at 0.6 to 1.8 m/s; all 16 fed a very slow fake at 0.2 m/s.

**Five ways to navigate**
1. *solo*: each drone uses its own motion sensor, pressure altitude and GPS.
2. *naive*: drones also measure distances to neighbors and treat each neighbor's estimate as independent.
3. *careful*: the same, but allowing that two estimates may share mistakes (covariance intersection).
4. *joint*: one filter over all 16 drones, which tracks how their errors are linked. Needs every reading in one place.
5. *map*: joint, plus a downward radar and a stored map, plus a second filter that never uses GPS and checks the first.

**Measured.** Average position error, share of drones within 5 m, drones flown into rock, whether each filter's stated doubt is honest (NEES, which should be 3), and for *map* how often and how fast it exposes a fake sent to everyone, and false alarms when there is no attack. Ranges are 95% bootstrap ranges over flights.
