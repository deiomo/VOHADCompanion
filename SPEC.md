# VOHAD Companion — SillyTavern Extension Spec

## Overview
Modular SillyTavern third-party extension for the **Voyage of Hopes and Dreams (VOHAD)** preset. Watches incoming chat messages for VOHAD combat markers and drives three independently toggleable modules: **Automatic Model Switching**, **Battle Music & SFX**, and **Cosmetic Visual FX**.

## State Detection (Core Engine)
Listens to `MESSAGE_RECEIVED`, `MESSAGE_SWIPED`, `MESSAGE_EDITED`, `MESSAGE_DELETED`, and `CHAT_CHANGED`. Uses the newest VOHAD combat marker in assistant messages, so regular conversation leaves the current phase and battle effects in place. Encounter cues play when combat begins. Defense shake plays when entering the Defense Phase. Editing or deleting messages, or switching chats, restores the resulting state without replaying one-shot cues.

Recognized markers accept optional whitespace inside the comment and are case-insensitive:
- **Player Phase (`inCombat = true`)**: `<!-- VOHD_PLAYER_START -->`
- **Defense Phase (`inCombat = true`, `isDefense = true`)**: `<!-- VOHD_DEFENSE_START -->`
- **Combat Ended (`inCombat = false`)**: `<!-- VOHD_RESULT_START -->`
- **Outcome**: The line following `[OUTCOME]` in a result block selects `VICTORY`, `ESCAPE`, or `TRUCE`. Missing or unknown values default to victory for compatibility.
- **Defeat (`inCombat = false`, `isGameOver = true`)**: `<!-- game_over -->`
- **Battle Class**: Line immediately following `[CLASS]` (`NORMAL BATTLE`, `MINI-BOSS`, `BOSS`, `CLIMAX BATTLE`, `BATTLE OF HOPES AND DREAMS`).

When the Combat Engine is on and the chat contains engine tags, the phase and outcome come from the engine instead of the markers (see module 4).

## Modules
1. **Model Switcher (`modules/profileSwitcher.js`)**: Switches SillyTavern Connection Manager Profiles via `/profile <name>` with per-class Story exceptions.
2. **Audio Manager (`modules/audioManager.js`)**: Loops class-specific BGM through Web Audio for gapless looping (with optional intro-then-loop points for bundled tracks in `TRACK_LOOPS`), falling back to an `<audio>` element for sources Web Audio cannot read. Smooth fade/crossfade, one-shot encounter, victory, escape, truce and game over cues, and a floating volume/mute pill. Empty track fields silence the corresponding class. Settings support single-source previews up to 12 seconds and per-track restoration of bundled defaults.
3. **Visual FX (`modules/visualFx.js`)**: Click-through overlay with Undertale and Duskfall themes: encounter burst, defense hit (shake, slash or shield ripple) plus a Defense Phase edge glow, per-class ambient rim glow and particles, and victory, escape, truce and game over effects. Flashes stay under three per second, and `prefers-reduced-motion` turns the motion off.
4. **Combat Engine (`modules/engine/`, `modules/combatEngine.js`, `modules/engineHud.js`)**: Off by default; pairs with the VOHAD Engine preset.
   - `engine/core.js` replays message tags into one state (party, enemies, inventory, currency, kills, phase, turn order). Dice use a seed from the message index and tag text, so a replay always gives the same results. Manual fixes from `/vohad` are stored in `message.extra.vohad_fixes`.
   - `engine/rules.js` holds the numbers: enemy HP by class, attack power, FIGHT/ACT/defense verdict tables, MERCY caps, rewards, LV.
   - `engine/prompt.js` builds the `[VOHAD ENGINE]` block, injected at depth 0 (configurable) as a system message by the manifest's `generate_interceptor` (`vohadInterceptor`, which runs the engine step and then the world step). Swipes and continues leave out the message being replaced.
   - `engineHud.js` draws the HUD above `#send_form` and the result lines under each message, using DOM calls and `textContent` only.
   - Tags (`<!-- VOHD_NAME {json} -->`, several per comment allowed, or a bare `VOHD_NAME {json}` line): ENCOUNTER, OPTIONS, FIGHT, ACT, ITEM, SPARE, SKIP, ATTACK, DEFEND, END, STATUS, GIVE, TAKE, GOLD, HP, KILL, JOIN, LEAVE, SETUP, ENV (the arena: objects, bystanders, factors; also accepted as `env` inside ENCOUNTER), plus `<!-- game_over -->`.
5. **World Trackers (`modules/trackers/`, `modules/worldTrackers.js`, `modules/worldUi.js`)**: Off by default.
   - `trackers/core.js` (pure) normalizes updates, merges them (scene and A-Life fields replace, NPCs/locations/news merge by name or nickname), reads the preset's hidden sheets leniently, and replays the chat. A tracker update is stored in `message.extra.vohad_world` with a hash of the message text and is ignored once the text changes (edit or swipe). It is also copied to the current swipe's `swipe_info` extra.
   - `trackers/prompt.js` builds the tracker request (instructions + current trackers + the last N messages without tags or HTML) and the `[VOHAD WORLD]` block for the story model.
   - `worldTrackers.js` runs the update after `MESSAGE_RECEIVED` every N replies (0 = manual), never during combat, through `ConnectionManagerRequestService.sendRequest` for a chosen profile or `generateRaw` for the current connection. The generate interceptor waits for a running update (max 2 minutes) and injects the block (depth 1 by default).
   - `worldUi.js` draws the scene bar above the chat box and the codex popup with DOM calls and `textContent` only.

## Prompt format
Companion and V5 use `#### Rule:` for instructions and `#### Tracker:` for world data and tracker tasks. Use `**section** :` and `*  ` bullets. Keep the literal `[VOHAD ENGINE]`, `YOUR JOB THIS REPLY` and `[VOHAD WORLD]` labels. Story replies put narration before optional choices and leave `VOHD_*` comments last. The separate tracker request strips V5 menus from GM history and resolves numeric player selections against the previous menu. It expects a single JSON object.

Wrap conditional preset text in `<!-- VOHAD rules: attack, defense -->` and `<!-- /VOHAD rules -->`. Keep blocks separate. Any listed selector can enable a block.

- `story` covers exploration, encounter openings and aftermath. `aftermath` adds result instructions.
- `combat` covers a fight. `action` covers resolving a party action. `turn` shares item and menu formats between party actions and defense. `attack` covers the end of a round or a separate enemy reply. `defense` covers judging incoming attacks. `climax` covers both special battle classes.
- `lv1`, `lv2`, `lv5`, `lv9`, `lv13` and `lv20` follow the atmosphere thresholds in `engine/rules.js`. With no known LV, all tiers remain available.

Unmarked text and blocks with only unknown selectors stay in the prompt. Disabling filtering removes the markers and keeps all enabled instructions.

## Replay performance
Combat and World Trackers each keep one result and one in-memory checkpoint for the current chat in `modules/replay.js`. Each replay checks message text, roles, relevant message extras and settings. An unchanged request reuses the read-only result. A new turn or a change near the end can resume from the checkpoint. Earlier edits, a different chat or changed replay settings trigger a full replay. No cache data is written to the chat.
