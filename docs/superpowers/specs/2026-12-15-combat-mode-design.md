# In/out of combat on the die roller

## Why
Every roll with a pool picked drains that pool, in or out of a fight, so
players keep pressing New round just to undo out-of-combat rolls. Pools only
matter round by round during combat.

## Goals
- Outside combat, rolls use their dice and leave every pool full.
- Getting into combat takes no extra tap in the usual case.
- Leaving combat leaves the character fresh.

## Non-goals
- No GM-wide combat switch: each sheet tracks its own state.
- No automatic New round when actions run out (possible later).

## Approaches considered
1. A plain switch only. Simple, easy to forget.
2. Rolling initiative starts combat, an End combat button ends it. Players
   who enter initiative by hand would have no way in.
3. Both (chosen by Josh): rolling initiative turns combat on, and a switch
   flips it either way by hand.

## Design
- `play.in_combat` (boolean, saved with the character, default false).
- An "In combat" switch on the roller and on the Actions strip/card, showing
  the same state.
- Rolling initiative turns combat on, starting with a fresh round (full pools).
- Turning combat off runs New round.
- Out of combat:
  - The roller does not spend pool dice and does not cap Dodge/soak to what is
    left.
  - Running a program spends no MCP dice or pool.
  - Beast dice don't drain; action buttons don't count down.
  - Ammo and Heat still move (a magazine empties regardless).
  - New round is hidden.
- In combat: everything works as today.

## Left to the builder
Exact placement and wording of the switch, within the Chrome style rules.
