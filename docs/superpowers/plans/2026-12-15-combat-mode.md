# In/out of combat Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Pools, MCP dice and loadout action costs only drain while the sheet is in combat.

**Architecture:** One saved flag, `CHAR.play.in_combat`, read through `inCombat()` in `static/sheet.js`. Every automatic spend checks it; `setCombat(on)` flips it and runs `newRound()`. Rolling initiative calls `setCombat(true)`.

**Tech Stack:** Plain JS, Playwright browser tests.

**Spec:** docs/superpowers/specs/2026-12-15-combat-mode-design.md

## Global Constraints
- Chrome look rules in AGENTS.md: tokens only, sentence case, no em dashes in new text.
- Bump `CACHE_VERSION` (sw.js) and `APP_VERSION` (static/rules.js) together.
- Manual counters (pool tile ±, action ±, Complex, Beast dice, Kismet) keep working in both states: they are the player's own bookkeeping.

## Review Focus
- Old saves with no `in_combat` load as out of combat.
- A shared (read-only) view never flips combat state.
- Re-rolling initiative while already in combat does not reset the round.
- Leaving combat mid-roll keeps the roller open.
- Out of combat, a program run says no dice were spent instead of "nothing to pay with".

### Task 1: Combat state and gating
**Files:** Modify `static/sheet.js`, `static/rules.js` (default `in_combat: false`); Test `tests/browser/combat.spec.js`
**Produces:** `inCombat(): boolean`, `setCombat(on: boolean): void`
- [ ] Failing tests: out-of-combat roll leaves pool full; Dodge not capped out of combat; initiative roll turns combat on and refills; leaving combat refills; in-combat roll still spends; New round hidden out of combat; program run spends nothing out of combat; switch shows on roller and Actions strip.
- [ ] Gate `rollerSpendPool`, `rollerPoolCap`, `runProgram` dice, `spendActionUnits`, `unskilledRoll` spend.
- [ ] Add switch to roller head, actions strip (both states) and actions card; hide New round when out.
- [ ] Update existing tests that expect spending to start in combat.
- [ ] Bump versions, run chromium suite, commit.
