# Troubleshooting tree review

Reviewer: independent service-tech review of all 48 trees (start-here + 47). Validator `python3 -I scripts/check_trees.py` passes after the edits (48 trees, all gotos resolve, all reachable from start-here).

Files edited: `scripts/build_trees.py` (then rebuilt `data/trees.json`), `data/trees_extra_a.json`, `data/trees_extra_b.json`. `app/data.json` was **not** touched; re-run `scripts/merge.py` to ship these changes to the app.

Overall: the trees are in good shape. Sequence of operation is right, they check airflow before charge, test capacitor/contactor/voltage before condemning a compressor, and do a µA check before condemning a flame sensor. Safety language is strong. The fixes below are mostly gaps and a few logic errors.

## Changes

### Safety
| Tree / node | Before → after |
|---|---|
| start-here / s1b | "Shut the appliance gas cock, then leak-test every joint to the burner." Joints downstream of a closed cock aren't pressurized, so this leak test can't work. → Leak-test with gas on, no ignition sources and the call off. Shut the cock as soon as you find a leak. |
| start-here / L4e (boiler relief discharging) | Had no relief-valve warning → added "Never cap, plug or raise the setting of a relief valve." |
| start-here / HE5 | Element resistance check → now says "(power off)". |
| furnace-limit-rollout / n23, n24 | Rollout checks covered vent, burners and manifold only, then "reset once". → n23 adds a heat exchanger and flue-passage inspection (camera if available). n24 now asks whether the heat exchanger is in spec before the reset branch. |
| ac-compressor-wont-start / n12, n20; ac-breaker-trips / n9 | "Kill power" before ohming the compressor → "Kill power **and discharge the capacitor**". |
| ac-compressor-wont-start / n2; ac-outdoor-not-running / n12 | Added hints that these are live 240 V tests (CAT-rated meter, keep clear of the fan). |
| ductless-comm-error / n8 | Live signal-terminal measurement had no warning → added a warning that the signal wire is often referenced to line voltage. |
| blower-runs-constantly / n9b | Gas burner lit with no call was buried as "a gas valve stuck open" → now says shut the gas off at the appliance now, replace the valve, and don't leave it in service. |
| wh-not-enough-hot-water / n10a | Pulled the cold nipple with the tank still under pressure → close the cold supply and open a hot tap to relieve pressure first. |
| furnace-no-heat / n13f (new) | Warns not to keep re-cycling the call with gas flowing and no light (delayed-ignition risk). |
| **A2L note** (new `A2L` constant in build script) | Added to every end that opens the refrigerant circuit: ac-runs-no-cool n9b/n11/n17; ac-compressor-wont-start n9d/n14/n22; ac-frozen-coil n12; ac-high-head n12/n12c; hp-not-heating n8/n13; ductless-no-cool-heat n12; ductless-ice n13/n14; humidity-high n12a; ac-short-cycle n15c; ac-breaker-trips n10a. It says to use A2L-rated recovery, vacuum and leak-detection tools, keep ignition sources away, and follow the OEM purge and brazing steps. |

### Technical accuracy
| Tree / node | Before → after |
|---|---|
| furnace-no-heat / n13b→n13c | Good inlet pressure + 24 V at the valve went straight to "no outlet pressure: replace gas valve", but manifold pressure was never asked about. → New n13e asks whether there is manifold pressure with the valve energized. No → replace the valve (n13c). Yes → new n13f: weak HSI, ignitor position, plugged orifices, burner alignment and crossovers, NG/LP orifice mix-up. |
| furnace-limit-rollout / n12 | "Check limit continuity cold; if it opens below its rating, replace." A cold continuity check can't show a limit opening early. → Watch a long cycle for the blower slowing or stopping (capacitor, ECM). Confirm the limit is closed cold. Replace it only if it opens while supply air is well below its rating. |
| furnace-blower / n8b | Good cap and free wheel → "motor failed" → now also covers a motor off on its internal overload: let a hot motor cool and recheck the windings before replacing. |
| ac-outdoor-not-running / n11 | "Coil is open: replace contactor" → now says to ohm the coil or check for a binding armature before replacing. |
| ac-compressor-wont-start / n9d | "Locked rotor… confirm and replace" → spells out the proof: near-LRA draw with a good cap, hard start fitted, correct voltage at the terminals during the attempt, and windings confirmed with power off. |
| start-here / C9 | "Is the compressor running (unit humming…)" — a locked-rotor hum would make the tech answer Yes. → Now asks about a cold suction line and hot discharge line. New hint: a hum without pumping counts as No. |
| hp-not-heating / n1 | "Is the outdoor unit running" (a fan alone counted as Yes) → asks whether the compressor **and** fan are running. |
| hp-not-heating / n11 | Charge check in heat without an airflow check → hint added to confirm indoor airflow first. |
| hp-defrost / n16 | Stuck in defrost blamed on a sensor reading "open… or warm while the coil is cold". That fault prevents defrost, it doesn't cause a stuck one. → Now asks whether the sensor reads shorted, or still cold/closed after the coil is warm and clear. |
| wh-gas-no-hot / n11 | Pilot lit, no main burner → "replace gas control". That condemns thermopile valves without checking them. → Thermopile controls: check thermopile mV under load and the sensor/ECO per the OEM first. Thermocouple controls: check the orifice, then replace the control. Also notes that an ECO trip means the tank overheated. |
| ac-breaker-trips / n4, n4a, n5 | Instant trip with the stat OFF ignored the crankcase heater, which is live with the contactor open. → Added it to the check, the repair and the "replace breaker" conclusion. |
| ac-short-cycle / n15c | LPS opening + airflow OK → "Low charge" → now says to confirm with superheat and subcooling first. |
| noise-indoor / n7 | Every squeal/rub led to "replace the motor" → replace a motor with worn bearings, re-center a rubbing wheel, replace mounts. |
| zoning-issues / n15a | A bypass that is "installed but broken" got the advice "add a bypass" → now says to repair or adjust an existing bypass first. |
| high-energy-bills / n17 | A dirty **outdoor** coil sent the tech to the indoor airflow-weak tree. → n17 now covers filter, indoor coil and airflow only. New n17b asks about the outdoor coil; new n17c is the clean-condenser end. |

### Logic
| Tree / node | Before → after |
|---|---|
| ac-compressor-wont-start / n3 | No voltage at the compressor → goto ac-outdoor-not-running, whose n16 sends you right back. That made a loop when the contactor was fine. → New n3 asks whether the contactor is pulled in with load-side voltage. Yes → n3a (open or burned wire/plug between contactor and compressor). No → n3b goto ac-outdoor-not-running. |
| blower-runs-constantly / n4 | "Still voltage on the removed G wire?" — the No answer was effectively impossible once the blower stopped when G was pulled. → Now asks for voltage with G also disconnected at the stat. Yes → cable short to R. No → the thermostat is sending G (check its settings). |
| ac-short-cycle / n1 hint | Measured Y–C at the condenser, which makes a float-switch trip look like a thermostat drop-out → measure at the stat subbase or the indoor board's Y terminal, ahead of any float switch. |
| packaged-unit-no-heat-cool / n6 | "No call reaching unit" → goto tstat-blank even when the display is on. → Asks whether the display is blank: Yes → tstat-blank. No → new end: check setup, then a momentary R–Y / R–W jumper at the unit board. |
| packaged-unit-no-heat-cool / n8 | Blower not running was a short end → now a goto furnace-blower, for the full PSC/ECM procedure. |
| wh-noise / n8a | End said "go through the leaking tree" → now a real goto wh-leaking, keeping the T&P warning. |
| furnace-blower / n10, n11 | This tree is also reached from cooling (start-here C3b), but n10/n11 only covered heat calls → both now cover heat and cooling (Y to the board, ECM cool tap). |

### Clarity
- start-here / k4: hint added that the boiler tree is for hot-water boilers only, and steam goes to the Manuals tab.
- boiler-no-heat / n16: cut from 367 to about 300 characters with the content unchanged.

## Open questions / judgment calls (not changed)
1. **Gas odor handling isn't consistent.** start-here separates a faint odor at the appliance (leak-test it) from a strong odor (evacuate). odor-smell n1→n2 evacuates on any gas smell. That's conservative and safe, but it contradicts the start-here flow. Should odor-smell copy the faint/strong split?
2. **CO thresholds.** odor-smell n5 uses ambient CO above about 9 ppm to shut off all combustion appliances. Many companies use 9 ppm to investigate and 35 ppm to evacuate or shut down. Use your company or local policy numbers?
3. **ac-runs-no-cool / n9** sends a heat pump with equal pressures in *cooling* to hp-not-heating, which is written for heat mode. It works if the tech switches modes, but a dedicated reversing-valve node (or tree) would be cleaner.
4. **No steam-boiler, oil-burner, heat-strip, electric-tankless or boiler-leak trees.** They're stubbed with end-node checklists (k9e, HE5, T0e, L4e, B3e). The content is fine, but these are real gaps.
5. **uneven-temps n2e / thermostat-wrong-temp n15d / zoning-issues n9c** send all non-heat-pump heat to furnace-no-heat, including boilers and electric furnaces.
6. **ac-breaker-trips n14** asks if the breaker is "smaller than the nameplate MOCP". A breaker between MCA and MOCP is legal. The end text is fine, but the question may push techs to upsize to MOCP by habit. Reword?
7. **Live testing.** Many questions need live voltage readings (normal for the trade). Only the key 240 V and signal-wire steps are flagged now. Should the app show one global "live test" reminder instead of per-node warnings?
8. **Fixed values to confirm against OEM data:** flame signal 1–6 µA (furnace-short-cycle n3), fan cap ±6% (ac-outdoor-fan-not-running n9), thermocouple 20–30 mV open-circuit (wh-gas-no-hot n8), HP rise 15–30°F (start-here HH8), defrost termination within 10–15 min (hp-aux-heat-always-on n7a). All are reasonable rules of thumb, and each node already says to check the spec.
9. **furnace-no-heat n2c** answers No after the R–W jumper to n3/n4 without saying whether to keep the jumper on for the next checks. Minor.
10. **WC3e (sulfur smell)**: some tank warranties are voided by removing or swapping the anode. Add a warranty note?

# Review of new trees

Reviewer: independent service-tech review of the 6 trees in `data/trees_extra_c.json` (reversing-valve, oil-furnace-no-heat, steam-boiler-no-heat, heat-strips-not-working, electric-tankless-no-hot, boiler-leak), the start-here nodes that route to them (B0, mOF, HE4/HE9, L4/L4s, B2, T0, HH8a, C12a), hp-not-heating n6/n16b and ac-runs-no-cool n9. Validator passes after the edits (54 trees, all gotos resolve, all reachable). `app/data.json` was **not** touched; re-run `scripts/merge.py` to ship.

Overall these are solid. The safety language is good: puff-back and repeated-reset warnings, never adding cold water to a hot dry steam boiler, relief and safety valves never capped, no bypassing LWCOs, limits or fusible links, purging air before re-energizing tankless elements, scald limits, and A2L notes on both refrigerant-opening ends. Most fixes below are logic gaps.

## Changes

### Safety
| Tree / node | Before → after |
|---|---|
| reversing-valve / n3b (new), n4 | Measuring coil voltage inside the outdoor unit had no live-test warning → added the 240 V / CAT meter / fan warning. |
| reversing-valve / n6 | Added a hint: never energize the solenoid coil while it's off the valve stem. |
| steam-boiler-no-heat / n2, n4b | Gauge-glass and LWCO blowdowns had no scald warning → added one. |
| steam-boiler-no-heat / n4a | Added: if it fired dry, inspect for cracked sections once it's cool and filled, before firing again. |
| steam-boiler-no-heat / n7g | Was a goto to boiler-no-heat, whose n4 asks for ≥12 psi cold pressure. A steam tech would answer No and land in leak and refill steps. → Now an end node with the gas burner checks (code, TT call, limit and spill switch, ignition sequence, pressures, gas valve, combustion test), plus no-bypass and gas-odor warnings. |
| boiler-leak / n2 | Added a warning to stay clear of the relief discharge outlet (scald). |
| boiler-leak / n6 | Expansion tank check now starts "with the boiler off and cool" and covers tanks with no isolation valve (drop system pressure to zero). |

### Technical accuracy
| Tree / node | Before → after |
|---|---|
| reversing-valve / n3 hint | "Rheem/Ruud energize in heating" → "many Rheem/Ruud models" (not all current models use B). |
| reversing-valve / n14 | Compressor condemned on "amps vs RLA" → now asks for low amps and correct terminal voltage, and to check rotation first on 3-phase scrolls. |
| reversing-valve / n19a | The heating capacity end now includes a heavily iced outdoor coil (defrost tree). hp-not-heating n6 skips that tree's iced-coil check. |
| oil-furnace-no-heat / n9c | High CAD reading blamed only on the cell → also notes that a smoky, unstable flame reads high. |
| oil-furnace-no-heat / n14 hint | "100–150 psi" → "100–150 psi or higher; the rating label governs" (many current burners run higher). |
| oil-furnace-no-heat / n11a, n21 | Also reached from steam-boiler n7o, but the text only covered furnaces (blower, filter, temperature rise) → now also covers boilers (low water, circulation, aquastat). |
| steam-boiler-no-heat / n7a | Said a plugged pigtail could explain the pressuretrol sitting at cut-out. It does the opposite: pressure rises past cut-out unseen. → Now: verify the gauge with a test gauge, check the settings and pigtail (with the correct explanation), then go to distribution. |
| heat-strips-not-working / n7 hint | Added sequencer staging delay: wait about 2 minutes before calling an element dead. |
| electric-tankless-no-hot / n9 hint | Modulating units draw less than rated amps at low demand → set to max temperature and run high flow before judging amps. |
| ac-runs-no-cool / n18 (build script) | High suction, low head and low amps went straight to "replace compressor" even on a heat pump, where a leaking reversing valve gives the same readings. → Now routes through n8 ("Is it a heat pump?"): heat pumps go to the reversing-valve tree, straight AC goes to n9b. n9's why text now says "equal or close pressures". |

### Logic
| Tree / node | Before → after |
|---|---|
| reversing-valve / n3b, n3c (new) | The wrong-mode branch only checked for *missing* coil voltage. A coil energized in both modes (O/B shorted to R, stat output, defrost board stuck) had no path, and the tree would have replaced a good coil or valve. → New n3b checks for 0 V in the mode that should leave the coil off. No → n3c (wiring, stat or defrost board). |
| oil-furnace-no-heat / n8, n8b, n8c (new) | "Flame but locks out?" No covered both "no flame" and "lit and ran fine after reset". The second case was sent to the spark check. → n8 asks whether flame lights. n8b asks whether it locks out with good flame (CAD path). n8c handles an intermittent lockout and goes on to the fuel, nozzle and combustion checks. |
| steam-boiler-no-heat / n2a (new) | start-here L4s sends steam *leaks* to this tree, but with a normal water level the tree never reached the water-loss end n4f. → New n2a: "Is the complaint water loss or a leak?" → n4f. |
| steam-boiler-no-heat / n3 | "Low or out of the glass" ("out" can mean above the glass too) → "below the normal line, or not showing after a blowdown". |
| steam-boiler-no-heat / n7b, n7l (new), n7c | n7b claimed the LWCO was closed, but it's never tested when the glass level is normal, and a scaled probe can hold the burner off with water present. → n7b now asks about that. n7l is the clean/replace end, and the gas/oil split moved to n7c. |
| steam-boiler-no-heat / n8 | "Making steam but some or all radiators cold?" No mixed "no steam" with "everything heats" → now "Does steam reach the mains?" |
| boiler-leak / n8, n8a, n8b | "Does it hold with the fill valve closed?" A tech seeing pressure *drop* would land on n8c ("pressure rises with the fill closed"), and a PRV simply set too high had no clear path. → n8 asks whether cold pressure is correct and stays there with the shutoff ahead of the fill valve closed. n8a asks whether it's set too high or creeps only with the shutoff open. n8b says to reset the PRV, then rebuild or replace it if it keeps creeping. |

### Clarity
- start-here / B0 hint: steam boilers often have a 0–30 psi gauge too, so the hint now leads with the sight glass and pressuretrol, and says they run at 2 psi or less.

### Checked, no change needed
start-here mOF, HE4/HE9, L4/L4s, B2, T0, HH8a, C12a and hp-not-heating n6/n16b route correctly. Also checked: the formulas (element amps = kW×1000÷V; tankless rise ≈ kW×6.8÷GPM), the CAD cell values (<~1,600 Ω in flame), the oil pump bypass plug rule (in for two-pipe, out for one-pipe), the 500-micron/decay evacuation and the one-pipe steam pressure guidance.

## Open questions (not changed)
1. **Steam water-loss flow ends at n4f.** After the water-loss end, the tech isn't routed on to the no-heat checks. That's fine for a leak complaint, but a combined "losing water and cold rooms" call needs a restart. Add a continue path?
2. **Oil boilers on the hot-water side.** start-here B1 sends every hot-water boiler to boiler-no-heat, which is gas-centric (n8a, n8c: gas pressure, HSI, flame rod). Oil-fired hot-water boilers should probably branch to oil-furnace-no-heat for the burner, as steam n7o now does.
3. **reversing-valve n13/n18 "cycle the coil to free the valve".** Some techs also lightly tap the valve body while shifting. That's common but OEMs vary, so it wasn't added.
4. **Oil tree n10 (jumper T–T).** On some primaries T–T is a dry-contact input fed by the primary itself, but on older stack relays the wiring differs. Fine as written for modern primaries; the hint could name the control types.
5. **Steam pressuretrol numbers** (cut-in about 0.5 psi, cut-out ≤ about 2 psi) and **boiler-leak's "more than about 10 psi rise"** are good rules of thumb, but confirm they match company practice.

## Follow-up: open questions 1 and 2 resolved
- **Q1, steam-boiler-no-heat / n4f:** changed from an end node to an action node (same advice and safety-valve warning, plus "if the rooms are also cold or heat is uneven, continue…") with next → n6 ("Does the burner fire on a heat call?"). Water-loss calls now carry on into the burner and distribution checks.
- **Q2, start-here B1 → new B1o:** "Is the boiler oil-fired?" Yes → goto oil-furnace-no-heat, with a why: same burner checks, skip the blower steps, use boiler-no-heat for circulation if the burner fires fine. No → boiler-no-heat as before (build_trees.py).
- **Q2, boiler-no-heat / n6 → new n6a/n6o (trees_extra_b.json):** before the gas-centric ignition steps (n7/n8a/n8c), n6a asks "Is the boiler oil-fired?" Yes → n6o goto oil-furnace-no-heat. No → n7 as before. This catches techs who enter the tree directly.
- Rebuilt; check_trees.py passes (54 trees, all gotos resolve, all reachable). `app/data.json` was not touched; re-run `scripts/merge.py` to ship.
