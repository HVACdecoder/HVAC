# Gas fireplaces — shared brief

The owner (HVAC technician) wants **gas fireplace inserts** added to HVAC Tools. Scope: gas fireplace inserts, plus the
closely related gas fireplaces (built-in/zero-clearance, direct-vent, B-vent), gas stoves and vented gas log sets,
because they share controls and manuals. Not electric, wood or pellet.
Equipment type in all data: `"type": "fireplace"`. Owner-level rules from the rest of the project apply:
- Error codes/test modes: from manufacturer literature, written in your own words, never steps that bypass safeties
  (thermocouple/thermopile/ODS/spill switch/high-limit); manufacturer-documented test buttons/jumpers are fine with
  their warnings.
- Manual links: manufacturer-hosted only (no ManualsLib, Scribd, retailers, eFireplaceStore etc.). Each URL must download
  and start with %PDF (curl -L). Allowed hosts are matched by the GOOD regex in /home/claude/hvac/scripts/merge.py — if a
  real manufacturer host you need isn't matched, list it in your report (don't edit merge.py).
- Brands (manufacturer → brand names): Hearth & Home Technologies (Heat & Glo, Heatilator, Quadra-Fire, Majestic,
  Monessen, Vermont Castings — the last three via HHT since 2021-ish; earlier CFM/Monessen), Napoleon, Regency (FPI),
  Travis Industries (FPX/Fireplace Xtrordinair, Avalon, Lopi), Valor and Kingsman (Miles Industries / Valor),
  Empire Comfort Systems (Empire, White Mountain Hearth), Innovative Hearth Products (Superior, Astria, Lennox Hearth,
  Majestic pre-2021?, Montigo?) — verify ownership, Mendota (Hearthstone), Jøtul, Enviro (Sherwood), Town & Country,
  Montigo, Desa/Vanguard/Comfort Glow if still hosted, Rinnai gas fireplaces (EX/EX-Series).
- Controls (cross-brand): SIT ProFlame / ProFlame 2 (IFC board, error flashes, remote), SIT 820/885 NOVA valves,
  Mertik Maxitrol GV60 / B6R / GV34, Honeywell/Resideo SmartValve where used, IntelliFire / IntelliFire Plus /
  IntelliFire Touch (HHT), Napoleon eFIRE, Valor Valor10/GV60 remote diagnostics, Skytech receivers.
