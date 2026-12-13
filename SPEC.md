# VOHAD Companion — SillyTavern Extension Spec

## Overview
Modular SillyTavern third-party extension for the **Voyage of Hopes and Dreams (VOHAD)** preset. Watches incoming chat messages for VOHAD combat markers and drives three independently toggleable modules: **Automatic Model Switching**, **Battle Music & SFX**, and **Cosmetic Visual FX**.

## State Detection (Core Engine)
Listens to `MESSAGE_RECEIVED`, `MESSAGE_SWIPED`, `MESSAGE_DELETED`, and `CHAT_CHANGED`. Uses the newest VOHAD combat marker in assistant messages, so regular conversation leaves the current phase and battle effects in place. Encounter cues play when combat begins. Defense shake plays when entering the Defense Phase. Deleting messages or switching chats restores the resulting state without replaying one-shot cues.

Recognized markers accept optional whitespace inside the comment and are case-insensitive:
- **Player Phase (`inCombat = true`)**: `<!-- VOHD_PLAYER_START -->`
- **Defense Phase (`inCombat = true`, `isDefense = true`)**: `<!-- VOHD_DEFENSE_START -->`
- **Combat Ended (`inCombat = false`)**: `<!-- VOHD_RESULT_START -->`
- **Defeat (`inCombat = false`, `isGameOver = true`)**: `<!-- game_over -->`
- **Battle Class**: Line immediately following `[CLASS]` (`NORMAL BATTLE`, `MINI-BOSS`, `BOSS`, `CLIMAX BATTLE`, `BATTLE OF HOPES AND DREAMS`).

When the Combat Engine is on and the chat contains engine tags, the phase comes from the engine instead of the markers (see module 4).

## Modules
1. **Model Switcher (`modules/profileSwitcher.js`)**: Switches SillyTavern Connection Manager Profiles via `/profile <name>` with per-class Story exceptions.
2. **Audio Manager (`modules/audioManager.js`)**: Loops class-specific BGM through Web Audio for gapless looping (with optional intro-then-loop points for bundled tracks in `TRACK_LOOPS`), falling back to an `<audio>` element for sources Web Audio cannot read. Smooth fade/crossfade, one-shot encounter/victory/game-over cues, and a floating volume/mute pill.
3. **Visual FX (`modules/visualFx.js`)**: Click-through overlay with Undertale and Starfall themes: encounter burst, defense hit (shake, slash or shield ripple) plus a Defense Phase edge glow, per-class ambient rim glow and particles, and victory / game over effects. Flashes stay under three per second, and `prefers-reduced-motion` turns the motion off.
4. **Combat Engine (`modules/engine/`, `modules/combatEngine.js`, `modules/engineHud.js`)**: Off by default; pairs with the VOHAD Engine preset.
   - `engine/core.js` replays every message's tags into one state (party, enemies, inventory, currency, kills, phase, turn order). Dice use a seed from the message index and tag text, so a replay always gives the same results. Manual fixes from `/vohad` are stored in `message.extra.vohad_fixes`.
   - `engine/rules.js` holds the numbers: enemy HP by class, attack power, FIGHT/ACT/defense verdict tables, MERCY caps, rewards, LV.
   - `engine/prompt.js` builds the `[VOHAD ENGINE]` block, injected at depth 0 (configurable) as a system message by the manifest's `generate_interceptor`. Swipes and continues leave out the message being replaced.
   - `engineHud.js` draws the HUD above `#send_form` and the result lines under each message, using DOM calls and `textContent` only.
   - Tags (`<!-- VOHD_NAME {json} -->`, several per comment allowed, or a bare `VOHD_NAME {json}` line): ENCOUNTER, OPTIONS, FIGHT, ACT, ITEM, SPARE, SKIP, ATTACK, DEFEND, END, STATUS, GIVE, TAKE, GOLD, HP, KILL, JOIN, LEAVE, SETUP, ENV (the arena: objects, bystanders, factors; also accepted as `env` inside ENCOUNTER), plus `<!-- game_over -->`.
