# VOHAD Companion

A SillyTavern third-party extension built for the **Voyage of Hopes and Dreams (VOHAD)** preset.

## Features
- **Automatic Model Switching:** Swaps to a faster Connection Manager Profile when combat starts and restores your main Story profile when combat ends (with optional per-class exceptions for Boss, Climax and Battle of Hopes and Dreams fights).
- **Battle Music & SFX:** Plays looping battle tracks per `[CLASS]` with smooth fades, plus optional Encounter, Victory, Escape, Truce, and Game Over cues and a floating volume/mute pill.
- **Visual FX:** Choose Undertale (default) or Duskfall (dark fantasy: indigo night, fountains of darkness pouring upward beside the chat, with a solid black battle HUD, teal edges and a heart crest) for themed encounter flashes, Defense Phase shakes, and class-specific ambient overlays.
- **Combat Engine (optional):** Tracks HP, MERCY, items, currency, kills, LV and party turns in code instead of trusting the AI, and gives you a clickable battle HUD. Needs the **VOHAD Fancy** preset.
- **World Trackers (optional):** A separate AI call keeps the scene, A-Life, NPCs, locations and news, so the story model doesn't have to write those sheets. It can use a cheaper model through its own Connection Profile.

## Requirements
- **SillyTavern 1.19.1 or newer.** Tested on 1.19.1. Older versions are untested.
- **Chat Completion API.** The setup check warns about Text Completion.
- **Combat Engine, Story choices, Continue in a new chat:** the **VOHAD v4 Fancy Version (NEEDS VOHAD COMPANION)** preset from [Voyage of Hopes and Dreams](https://github.com/deiomo/VoyageOfHopesAndDreams). The Standalone Basic preset only works with the music, visual FX and Model Switcher.
- **Model Switcher and a separate model for World Trackers:** Connection Profiles, from SillyTavern's built-in Connection Manager.

## Installation in SillyTavern
1. Open SillyTavern → **Extensions** (stacked blocks icon) → **Install extension**.
2. Paste this repository's GitHub URL and click **Save**.
3. Open **Extensions → VOHAD Companion** to configure your Connection Profiles, audio tracks, and visual FX toggles. Each part of the settings (Model Switcher, Battle Music & SFX, Visual FX, Combat Engine, Random Encounters, NSFW Battles, World Trackers) is a section you can open and close.
4. Click **Check my setup** (or type `/vohad check`). It compares your settings with the selected preset and lists anything that doesn't match. For example: the engine is on but the preset's Engine Tags prompt is off, world trackers are on while the preset's own sheet prompts are still on, a Connection Profile was deleted, or the API isn't Chat Completion.
   - Most problems have a button under them that fixes it, such as **Turn it on**. The list updates as you go.
   - **Fix all** runs every fix that has only one right answer. When there are two (for example: turn NSFW battles on, or turn the Horny Enemies prompt off), you pick.
   - Some things need you, so they have no button: the API type, a deleted profile, an old copy of the preset.
   - Fixes to preset prompts work right away. To keep them in the preset file, press **Update current preset** (the save icon) in the Chat Completion presets.

In **Model Switcher**, select your existing SillyTavern profiles from the **Story Profile** and **Combat Profile** dropdowns. Create new profiles in SillyTavern's **API Connections** menu.

Use **VOHAD: Stop / Reset Battle** in the wand menu beside the chat box to end the engine's battle, stop battle audio and effects, and return to the Story profile if Companion switched you to Combat. A new combat marker in a later message can start the effects again.

Under **Extensions → VOHAD Companion → Battle Music & SFX**, click **Upload** next to a battle track or cue to choose an audio file up to 50 MB. SillyTavern stores the file in your user data and saves it in that slot. You can also enter a URL or a filename from the extension's `audio/` folder.

Every battle class comes with a default track in the `audio/` folder: `normal_battle.mp3`, `mini_boss.mp3`, `boss.mp3`, `climax_battle.mp3`, and `hopes_and_dreams.mp3`. Tracks loop without a gap, and the Battle of Hopes and Dreams track plays its opening once before looping. Saved assignments take priority when you update Companion.

- **Preview** plays up to 12 seconds. Battle music continues silently until the preview stops.
- **Default** restores one bundled track. Clear a field and leave it to silence that slot. Neither action deletes uploaded files.
- Victory, escape and truce have separate banners and optional sounds in both Basic and Fancy. Older Basic results without a recognized `[OUTCOME]` still use Victory.
- Move the volume slider above zero to unmute audio, even outside battle.

During a battle, the floating audio controls mute the music and set the volume. If your browser blocks autoplay, tap **Play Battle Music** there.

## Combat Engine

The combat engine moves VOHAD's game rules out of the AI and into the extension. The AI still writes the story and judges how well your actions and defenses work; the engine does all the numbers, so HP, MERCY and items can't drift.

**Setup**
1. Import the **VOHAD v4 Fancy Version (NEEDS VOHAD COMPANION)** preset from the [Voyage of Hopes and Dreams](https://github.com/deiomo/VoyageOfHopesAndDreams) repository and select it. The **VOHAD v4 Standalone Basic** preset does not write engine tags.
2. Open **Extensions → VOHAD Companion → Combat Engine** and tick **Enable combat engine**.
3. Optional: set the starting max HP, **Maximum party size** (1–12 total members including your PC; default 4), and a currency name (leave it blank and the AI names one in its first reply; until then amounts read as "money"), and tick **No game over on party wipe** if a lost fight should end in DEFEAT instead. Lowering the party limit keeps your existing companions but blocks new recruits until there is room. The limit applies to new replies and manual joins; old rolls and accepted/rejected joins stay as played.
4. Turn off the old battle-screen regex scripts for this preset; the HUD replaces them.

**How a turn works**
- A battle HUD sits above the chat box: enemies with HP and MERCY bars, your party with whose turn it is, and FIGHT / ACT / ITEM / MERCY / ENV / SKIP buttons. Clicking an option sends the command; **Other…** lets you type your own ACT. Typing any action yourself still works.
- **ENV** shows the arena in both the player phase and the defense phase: usable objects, bystanders and factors (terrain, cover, lighting, hazards). Clicking one starts a message such as `ENV (Awning pole): ` for you to finish. The AI keeps the arena up to date with `VOHD_ENV`.
- Party members act one at a time (PC first, then companions). After the last one, the enemies attack; describe your defense and send.
- Before every reply the AI receives a short engine block with the true state and exactly what to do this reply. It ends its reply with small hidden tags (`<!-- VOHD_ACT {...} -->`), and the engine rolls the dice and applies the results.
- The results appear under each AI message (damage, MERCY gains, items, LV ups, rewards). Engine notes in italics point out tags the engine had to ignore.
- **After a fight**, the HUD shows a recap until the next reply: VICTORY (or TRUCE, ESCAPED, DEFEATED), rounds, damage dealt and taken, HP healed, items used, times downed, and who was spared, defeated or killed. **OK** closes it. The same recap stays as a line under the reply. It's only for you; the AI isn't sent it.
- **↶ Undo** in the HUD's top row takes back the last turn: it deletes the last reply and the command before it (after you confirm), puts your command back in the chat box, and the battle returns to that point. It is greyed out while the AI is writing.
- **Floating HUD (desktop):** press **Float** in the HUD's top row to make it a window:
  - Drag it by its top bar and resize it from the corner grip. On a wide screen it starts beside the chat column, so the chat keeps its full height.
  - It remembers its spot. Double-click the bar, or use **Reset the floating HUD** in the engine settings, to put it back.
  - **Dock** returns it above the chat box.
  - Phones and small windows always keep it docked.
- While the AI writes, the HUD shrinks to its top row so the reply has room. By default this happens on phones only. **Shrink the battle HUD while the AI writes** in the engine settings can make it always or never shrink.
- **Keyboard (desktop):** `1`–`9` pick a command, or a choice once a menu is open. The numbers show on the buttons when you have a mouse. Arrow keys move between buttons and `Esc` closes a menu. The number keys also work from the empty chat box, but not in the defense phase, where you're meant to type. Once you've started typing, digits type normally. Turn this off with **Keyboard controls in battle**.
- The engine and World Trackers reuse the unchanged part of the chat to speed up long campaigns. Swipes, edits and deletions still update the state. Dice are tied to the message, so results stay the same when you reload.
- **Hidden messages still count.** Summary and memory extensions (and `/hide`) hide old messages from the AI, but the HUD, party, items and LV keep everything that happened in them. Only real system messages (narrator, comments, tool calls) are skipped.
- If the AI forgets a status or names an enemy that is already down, the engine fills in for it, so a battle can't get stuck: an attack from a defeated, unknown, afraid or wildly confused enemy is counted for an enemy that can attack and hasn't yet, and when no enemy can attack, the round moves on.
- **Defense habits:** the AI notes what each member did to defend ("ducked behind the fruit crates"). When enemies attack again, the engine block lists everyone's last few defenses, so the AI can tell a repeated habit (judged harsher; stronger foes bait it) from a new idea, even another creative dodge, which is judged on its own merit.
- **CONFUSED enemies** are decided by the engine: each round a confused enemy may miss everyone, hit itself or hit another enemy (never below 1 HP), or attack normally. The AI is told before it writes the attacks.
- **Why that number?** Results with a breakdown have a small **?** after them. Click (or hover) to see the math: the 1d6 roll, attack power, verdict, statuses and the final damage for FIGHT; the verdict's MERCY range, repeat penalty and status bonus for ACT; and how big an enemy attack could be before your defense.
- **Status explanations:** status chips in the HUD (BURNING, CONFUSED, BOUND…) explain themselves. Hover one, or tap it on a phone, to see what it does in numbers. Statuses the engine doesn't run say that the AI decides what they do.
- **Your last defenses:** in the defense phase, the HUD shows each targeted member's last two defenses (what they did and how it went), so you can see when you're about to repeat yourself.
- **Only the rules a reply needs:** the Fancy preset marks which battle rules belong to which part of a fight. Story replies skip the battle rules (about 2,200 tokens), and each battle reply gets only the ones it needs. The rules stay in the preset, so you can still edit them there. Turn it off with **Send only the battle rules each reply needs**; then every rule is sent, as before.

**Random encounters**

With the combat engine on, the extension rolls for random encounters instead of the AI. Set how often under **Random Encounters**:

| Mode | Chance per story reply | Where | Rest after a fight |
| --- | --- | --- | --- |
| Normal *(default)* | 30% | Dangerous places only | 2 story replies |
| Fight anywhere | 30% | Safe places too, may interrupt conversations | 1 story reply |
| Chaos | 50% | Dangerous places only | none |
| Custom | you choose | you choose | you choose |

- Your message is rolled once, outside fights. On a hit, the engine block tells the AI `RANDOM ENCOUNTER: start a NORMAL BATTLE in this reply with 2 enemies…`. On a miss, the AI is told nothing, so story replies don't carry dice rules.
- If a fight would break a big emotional scene, the AI may hold it for one reply; then it has to start it. (In **Fight anywhere** it may interrupt.)
- **Safe** and **Dangerous** come from World Trackers when they're on. Otherwise the AI is asked to skip the encounter somewhere safe.
- Swipes keep the same roll. Deleting and resending your message rolls again.
- **Encounter themes** (optional): one per line, with `x5` at the end for weight (`x0` switches a line off). A theme is rolled once per random encounter. It shows under the battle header and stays in the AI's block until the fight ends. **Pick the foe's gender** adds male or female the same way.
- Only the fight the AI was told to start gets the roll's theme and gender. A fight you start yourself, or one that starts somewhere safe where the AI never heard of the roll, stays theme-free. If the AI runs a different fight instead of the rolled one, it marks it `"random": false`.
- Each roll is saved on your message the first time the AI uses it. Changing the list or the settings later won't change a fight that has already started.

**Story choices**

Outside battles, when a reply ends with a numbered list of actions (the Fancy preset asks for one after *What will you do?*), the HUD shows them as buttons. Click one to send it. **×** hides them until the next reply. A short line or two after the list, like a countdown or chapter line, is fine when the list follows a question such as *What will you do?*. Lists inside the story (steps, menus, a list in the middle of a reply) are left alone. Turn it off with **Story choices as buttons** in the engine settings.

**Continue in a new chat**

Long campaigns get slow and expensive. **Continue in a new chat** starts a fresh chat with the same character and carries over the party (HP, max HP, LV growth), items, currency, kills and LV, the World Trackers (scene, NPCs, places, news), and this chat's own battle choices. Find it in the HUD's **Party & items** panel, in the wand menu, or as `/vohad continue`. It shows what it will carry and asks first.
- Only between fights, and not after a game over.
- The old chat is left as it is.
- The story text doesn't carry. The new chat starts from the greeting. The engine block and the trackers tell the AI the party, items and places, but not what happened, so sum it up in your first message (a summary extension's last summary works well).

**Per chat**

Each chat can have its own encounter mode and NSFW setting: a quiet slice-of-life chat with encounters off, a dungeon crawl on Chaos, NSFW on in one chat only. Open them with the HUD's **⚙** button (outside battles), or with **VOHAD: This Chat's Battles** in the wand menu (it works before the HUD appears). "Settings" means the chat follows the extension settings. The choices are saved in the chat. While a chat has its own choices, its ⚙ is marked **⚙\***. **Check my setup** checks them for the open chat.

**NSFW Battles (18+)**

These are for the Fancy preset's Horny Enemies / Degrees of Lewdity mode, and are off by default. While they're on, they replace the general theme list and the 50/50 gender pick:
- **Themes:** the mode's 44 themes are built in. Untick any you don't want; "Pervert that fits within context" (the AI picks a kink that suits the scene) keeps its ×28 weight. You can add your own lines with weights too.
- **Male/female mix:** a slider sets it, from 0% to 100% female.
- **Prerequisites:** NSFW Battles need Random Encounters on. The preset's Horny Enemies prompt and **No game over on party wipe** must both be on too. **Check my setup** flags anything missing.

**Fixing mistakes**

Use `/vohad` in the chat box. Fixes are saved on the latest message.

| Command | Does |
| --- | --- |
| `/vohad state` | Shows exactly what the AI is told |
| `/vohad hp Rowan 20`, `/vohad maxhp Rowan 24` | Sets HP for a party member or enemy |
| `/vohad mercy Pebblesworth 50` | Sets an enemy's MERCY |
| `/vohad gold 30`, `/vohad kills 3` | Sets currency or kills (LV follows) |
| `/vohad give Fizzy Plum x2 heal 8`, `/vohad take Fizzy Plum` | Adds or removes items |
| `/vohad join Ari 18`, `/vohad leave Ari` | Changes the party |
| `/vohad end`, `/vohad revive` | Ends the current battle, or undoes a game over |
| `/vohad check` | Checks the preset and settings for setup problems (works with the engine off too) |
| `/vohad continue` | Starts a new chat with the party, items and trackers carried over |
| `/vohad debug` | Copy debug info (below) |


**Reporting a bug:** **Copy debug info** (in the settings under Check my setup, or `/vohad debug`) makes a report to paste into an issue. It includes:
- versions, the API, model and preset;
- the setup check;
- the engine state and which rules were sent;
- the World Trackers counts;
- the engine tags from the last three replies and what the engine made of them;
- your settings, with keys and long data hidden.

It has no story text, but it does show character and party names, so read it before you share it.

**Developing:** the rules live in `modules/engine/` with no SillyTavern imports. Run the tests with `npm test` (Node 20+).

## World Trackers

Cheaper models often forget the hidden scene, A-Life, NPC, location and news sheets, or write them slightly wrong so the display regexes can't read them. World Trackers take that job away from the story model.

**Setup**
1. Open **Extensions → VOHAD Companion → World Trackers** and tick **Enable world trackers**.
2. Choose **Update every N story replies**: 1 updates after every reply, 3 after every third, and 0 only when you press **↻**.
3. Optional: pick a **Tracker connection profile** to run the tracker on a cheaper or faster model without switching your chat model. "Same as the chat" uses your current connection.
4. In the **Fancy** preset, turn off **Scene Sheet**, **A-Life World Tracker** and **NPC, Location & News Sheets**, and turn on **🛰️ World Trackers by VOHAD Companion**.

**How it works**
- After a story reply, the extension sends the last few messages and the current trackers to the tracker model, which answers with a small JSON update. The update is saved on that message, so swipes, edits and deleted messages roll the trackers back correctly, and each swipe keeps its own.
- A scene bar above the chat box shows the location, region, date, time, weather and Safe/Dangerous zone. **World ▸** opens the nearby NPCs, tasks, GM notes (folded, as they may spoil things) and world activity. **Codex** lists every NPC, location and news item with search.
- Before each story reply, the story model gets a short `[VOHAD WORLD]` block with the scene, world activity and the sheets of NPCs who are present. Known NPCs and places named in your message or the last reply get their sheets too, so a returning character is in character from their first line. If an update is still running when you send, the reply waits for it (up to 2 minutes; this can be turned off).
- During battles, updates pause, the bar hides behind the battle HUD, and the story model gets a short block (scene, NPCs present and the place) since the engine block carries the fight.
- Hidden messages (from summary or memory extensions, or `/hide`) keep their tracker updates, so hiding old replies doesn't roll the world back.
- Names in any script work (Cyrillic, Greek, Chinese, Japanese, Korean, Thai…), for targeting in battle and for matching NPCs in the codex.
- NPCs are **major** or **minor**. Major means party members (ever), anyone seen in 3 or more different scenes, anyone in an A-Life goal or relation, or anyone the tracker AI calls major. Everyone else is minor: people met in passing and random-encounter foes. A random-encounter foe stays minor whatever the tracker AI says, until it joins the party, recurs, or you pin it. What it changes:
  - Every major NPC stays in the story model's "Other known NPCs" list. Only the 10 most recently met minor NPCs are listed.
  - Minor NPCs in the scene get a one-line note. Major ones get their full notes.
  - At the 300-NPC cap, minor NPCs are dropped first. Major ones are kept.
  - The codex lists major NPCs first. Use **Pin as major**, **Pin as minor** or **Unpin** on an NPC to override the tier. Pins are saved per chat and carry over with Continue in a new chat.
- An NPC the tracker calls by a short name one turn and a full name the next ("Jimble" / "Jimble Pebblesworth") stays one codex entry, with the short name as nickname. Two NPCs sharing a first name are never merged.
- Sheets the story model still writes (older chats, or a model that writes them anyway) are read too, leniently: `-` bullets, missing lines and reordered fields are fine.
- `/vohad-world update`, `/vohad-world codex` and `/vohad-world state` work from the chat box or Quick Replies.

**Cost:** one extra call per update. It reads the tracker instructions, the current trackers and the last 6 messages (adjustable), roughly 2–4k tokens, and writes up to 4000 tokens (adjustable). Thinking models (GLM, DeepSeek R1, …) spend part of that on thinking; if updates fail, raise it, or use a model without thinking. A reply cut off by the limit is repaired and the complete part kept, and **See reply** next to an error shows what the tracker model sent.


## Look

The battle HUD, results and (by default) the scene bar and codex use a retro pixel style: black boxes with white frames, command buttons with small pixel icons, and `* choice` option lists where a red pixel heart marks the command or option you're on. Spareable enemies show in yellow. During a battle the AI's replies sit in a black battle box (in your normal chat font, with the engine results as the box's last section) and your commands shrink to slim ▶ lines (**Battle replies in a battle box** in the engine settings); the background beside the chat fades to black while the chat keeps its colour (**Black backdrop beside the chat during battles** in the Visual FX settings). Turn off **Pixel style for the scene bar and codex** in the World Trackers settings to have those follow your SillyTavern theme instead.

The icons are original. Fonts: [VT323](https://fonts.google.com/specimen/VT323) and [Silkscreen](https://fonts.google.com/specimen/Silkscreen), bundled in `fonts/` under the SIL Open Font License (see `fonts/OFL-*.txt`).
