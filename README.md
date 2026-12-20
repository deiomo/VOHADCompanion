# Momentum RPG · 0.1.0

A setting-neutral Chat Completion preset and companion for SillyTavern. The card supplies the world and voice. The model judges intent and describes the action. Momentum Companion owns dice, health, skill costs and progression.

## Install the pair

1. Stop SillyTavern. From its installation directory, run the following command to install the [Momentum branch of the companion](https://github.com/deiomo/VOHADCompanion/tree/Momentum) in its own folder.

   ```sh
   git clone --branch Momentum --single-branch https://github.com/deiomo/VOHADCompanion.git public/scripts/extensions/third-party/MomentumCompanion
   ```

   You can also [download the branch ZIP](https://github.com/deiomo/VOHADCompanion/archive/refs/heads/Momentum.zip), extract it and rename the extracted folder to `MomentumCompanion`. Place it under `public/scripts/extensions/third-party/`. Check that `MomentumCompanion/manifest.json` sits directly inside the folder.

2. Restart SillyTavern and refresh the browser. Use Chat Completion on SillyTavern 1.19.1 or newer. Disable VOHAD Companion and any global battle or tracker regexes for this session. Enable Momentum Companion and its Combat Engine.
3. Download [Momentum RPG.json](https://raw.githubusercontent.com/deiomo/VoyageOfHopesAndDreams/Momentum/Momentum%20RPG.json) and import it in Chat Completion presets. Select it. Allow its one prompt-only Regex script to keep hidden events out of old model messages. It leaves the saved chat intact for replay. Adjust context and response limits to your model. Defaults are 32,768 and 1,536 tokens.
4. Open a new chat. Run `/momentum check`. Keep Momentum Companion enabled while using this preset and disable it for unrelated presets. Its state block applies across chats while enabled.
5. World Trackers are optional and off by default. Enabling them adds separate model calls. The connection profile switcher is also optional. No music files are included.

## First fight

Choose a card and try “A rival blocks my exit and challenges me to a practice duel. I accept. Start a normal battle with one opponent.” The opening should leave you at your first decision. Check for a green HP bar, a blue bar at 25 Momentum and a mark on the opponent's HP bar.

- Choose FIGHT, pick a target and add optional flavour. Click FIGHT again to confirm. An unmarked combat attempt also defaults to FIGHT.
- When a move is incoming, describe how each target responds. Try a different defense next time. If an attack tag was omitted, the Enemy Turn button requests it.
- At 50 Momentum, try SKILL → Strong → the rival, then write “Catch their blade on my guard and drive them back.” The selected target controls scope. Pick All enemies for area damage or Party for group healing. An escape skill can target the acting member.
- DEMAND SURRENDER appears at the threshold. Defeated and yielding enemies award equal XP when the battle ends in victory. Story-locked encounters block surrender and escape.
- Undo removes the last command and its replies. Inspect `/momentum state` or use `/momentum debug` if a reply stalls. Review diagnostic text for private names or scene details before sharing. Try `/momentum end` to reset a stuck battle. Between fights, `/momentum continue` carries the party, XP, items and available world records into a new chat.

## Rules used in this build

Each member starts at 25 and resets to zero afterward. Downed members retain charge within a fight. Quick costs 25, Strong 50 and Ultimate 100 at LV 3. Costs apply on sending. Half of 25 is kept as 12.5 on a fizzle. A missing skill event refunds the full cost and leaves the action open. Partial duration rounds up. A partial escape fizzles. A partial Ultimate persuasion raises the surrender line by 50 percentage points. Boss and Climax surrender require explicit story permission and use 20% when allowed. Boss HP uses the proposed 1.5 multiplier. Enemies use ordinary attacks. A safe full rest can restore the party between battles.

Each party member sends a separate action. A round can therefore take several model replies, including defense. Recent skills last in the current chat. The settings support RPG_ and MOM_ events. Both replay across prefix changes.

## Verification

Run `npm test` with Node 22+ from this folder. No dependency install is needed. Run `node scripts/balance.mjs` for 1,000 seeded trials per cell. These are LV 1 combat estimates with ordinary hits, clean defenses, one foe, a rotating attack target and no counters. The mixed strategy spends on Strong single-target damage as soon as affordable.

| Fight | FIGHT only | Mixed | Design target |
| --- | ---: | ---: | ---: |
| Normal, solo | 3.83 | 2.56 | 2–4 |
| Mini-boss, solo | 8.83 | 5.63 | 4–6 |
| Boss, party of three | 8.76 | 6.17 | 5–8 |

The HUD was exercised in a Chromium test page. Real SillyTavern sessions and the two-model playtest remain outstanding. During playtesting, check a fresh chat and a swipe, a companion turn, a counter, an unaffordable skill, a story lock, a victory drop, and carry-over on each model. Record missed tags separately from combat balance.

## Source

Derived from deiomo's [VOHADCompanion](https://github.com/deiomo/VOHADCompanion/tree/d5aa10803ab85b2853764104d2654604d7655691) and the Chat Completion format of [VoyageOfHopesAndDreams](https://github.com/deiomo/VoyageOfHopesAndDreams/tree/750ae126b6c7afb1534aff3e79f449f698974462). The Momentum story prompts were written for this version. Shared replay, tracker, window, audio, profile and chat utilities remain under modules. Combat tables, command handling and prompts live in modules/engine.
