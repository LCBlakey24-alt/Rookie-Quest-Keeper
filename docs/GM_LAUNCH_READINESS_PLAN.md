# Keeper release checks for GMs and players

**Free beta, 20 December 2026.** Wider launch is on hold. Follow [#238](https://github.com/LCBlakey24-alt/Rookie-Quest-Keeper/issues/238) and [the product roadmap](ROOKIE_QUEST_PRODUCT_ROADMAP.md). Read the [international register](legal/INTERNATIONAL_LAUNCH_READINESS.md) and [processing inventory](legal/PROCESSING_INVENTORY.md) before expanding access. Use [Slate and Ember](DESIGN_SYSTEM.md) on existing layouts.

## What changed on main

| Merged PRs | Change tested | Evidence and limits |
| --- | --- | --- |
| #1181–1189 | Revocation, invitations, TV pairing, reconnect and delivery receipts | Tested scoped API and socket behaviour, including three local browser contexts with disposable records. A client receipt confirms delivery to the app only. |
| #1190–1199 | Account-specific drafts and rolls, 3D dice, table conflicts and remote scenes | Browser and API checks cover account changes and rejected updates. Recheck sleep, reconnect and frame rate on real devices. |
| #1200–1207 | Private notes, recipient membership, handout edits and phone controls | Tested restricted recipients and stale edits. #1207 corrected rejection of text-only file labels introduced in #1205. Prior deliveries and downloads may still exist. |
| #1208–1211 | Text-only Rook drafts, mandatory account permission, save and deletion feedback | Simulated provider, attachment and failure tests. Verify actual vendor settings separately. |
| #1212–1218 | Session ownership, privacy requests, recovery, provider linking and removal of staff impersonation | Local DB, API and synthetic browser tests. Request a fresh recovery link if an older one fails. Refresh tabs and sign in again if required. |
| #1219–1223 | Assignment, campaign CSV, moderation conflicts and admin outages | Local standalone and replica DB tests, browser checks for export and retry. Linked assignment requires transaction support. |
| #1224 | Optional analytics tied to a verified account on one browser | Simulated script and cross-tab tests. An old browser-wide opt-in has no effect. |

## Release blockers and next checks

| Priority | Owner | Evidence required |
| --- | --- | --- |
| P0 security #421, #877, #883 | Operator with engineering | Privately assess historical exposure and credential rotation. Record impact, response and any notification decision. Repeat isolation tests after authorisation or storage changes. |
| P0 privacy and rights #881–883 | Operator with counsel | Complete the register and content review. Hold #880 for separate verification and approval. |
| P1 deployments #888 | Repository and hosting owner | Prove automatic Render delivery from a new backend merge. Last verified API was `e215426d` (#1222), deployed manually. A successful web build gives no evidence about the API. |
| P1 recovery #567, #933 | Engineering | Test failed sign-in, offline packs, conflict review, deletion and restoration on isolated data. Exercise a private recovery drill before admitting new customers. |
| P1 live table #915, #930 | Engineering and testers | A saved encounter must survive a battle, reconnect, end and a retried allocation without mutating its template or duplicating items. |
| P1 dependencies #889 | Engineering | [Recheck browser dependencies](security/DEPENDENCY_TRIAGE.md) separately from developer tooling. Track the remaining issues by package and affected workflow. |

## Repeatable release check

1. Check open work and current main. Review the diff, tests, conflicts and exact head after each merge. Run Character Audit, the build and responsive workflows, plus Homebrew Regression for affected paths. Run backend tests independently. At #1222 the local suite passed 1,545 tests and skipped 581. Record skips and their prerequisites, especially DB and live integrations.
2. Use synthetic accounts only. Try a new empty GM, two campaigns for that GM, an unrelated GM, an invited player, then a removed player and another user in the same browser. Include staff summaries, suspended access, offline reloads and delayed responses. A failed read needs a retry. A failed edit must leave the draft available.
3. Start in Prep. Create a calendar, change seasons, check generated weather, override it and reopen. Preview a workbook and cancel, then confirm once. Verify NPC, map, calendar, notes and handout ownership. Keep private campaign data out of templates and Rook by default.
4. In Live Play pair a separate screen. Check both linked and fallback maps, hidden enemies, initiative, dice, resource spending, handout recipients, an expired link and a sleeping display. Check confirmed delivery separately from a local preview. Reopen the original template after combat.
5. Test small and large phones, landscape tablet and desktop, keyboard and reduced motion. Verify usable focus, 44 px touch targets, visible Back, Start and retry controls, and no drawer or status overlap. Test the [three PDF downloads](CHARACTER_PDF_EXPORT_HANDOFF.md) with a synthetic character.
6. Match the Vercel production commit and the last backend-changing commit separately. Run `python3 scripts/verify_backend_release.py --wait-seconds 480` from main. Confirm Render and the public API agree. If delivery stalls, verify the desired commit and previous live version before a controlled release. Never publish raw logs or working links.
7. On regression stop further merges. Contain affected functions, preserve evidence privately and issue a reviewed fix. Roll back only to a compatible revision that keeps access controls intact. Keep older data readable. Never reset a live database as part of a code rollback.
