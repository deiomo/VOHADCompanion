# VOHAD Companion

A SillyTavern third-party extension built for the **Voyage of Hopes and Dreams (VOHAD)** preset.

## Features
- **Automatic Model Switching:** Swaps to a faster Connection Manager Profile when combat starts and restores your main Story profile when combat ends (with optional per-class exceptions for Boss / Climax / Hopes & Dreams fights).
- **Battle Music & SFX:** Plays looping battle tracks per `[CLASS]` with smooth fades, plus optional Encounter, Victory, and Game Over cues and a floating volume/mute pill.
- **Cosmetic Visual FX:** Choose Undertale (default) or Starfall for themed encounter flashes, Defense Phase shakes, and class-specific ambient overlays.
- **Combat Engine (new, optional):** Tracks HP, MERCY, items, currency, kills, LV and party turns in code instead of trusting the AI, and gives you a clickable battle HUD. Needs the **VOHAD Engine** preset.

## Installation in SillyTavern
1. Open SillyTavern → **Extensions** (stacked blocks icon) → **Install extension**.
2. Paste this repository's GitHub URL and click **Save**.
3. Open **Extensions → VOHAD Companion** to configure your Connection Profiles, audio tracks, and visual FX toggles.

In **Model Switcher**, select your existing SillyTavern profiles from the **Story Profile** and **Combat Profile** dropdowns. Create new profiles in SillyTavern's **API Connections** menu.

Use **Stop / Reset Battle** in the wand menu beside the chat box to stop battle audio and effects and return to the Story profile if Companion switched you to Combat. A new combat marker in a later message can start the effects again.

Under **Extensions → VOHAD Companion → Battle Music & SFX**, click **Upload** next to a battle track or cue to choose an audio file up to 50 MB. SillyTavern stores the file in your user data and saves it in that slot. You can also enter a URL or a filename from the extension's `audio/` folder.

Every battle class comes with a default track in the `audio/` folder: `normal_battle.mp3`, `mini_boss.mp3`, `boss.mp3`, `climax_battle.mp3`, and `hopes_and_dreams.mp3`. Tracks loop without a gap, and the Hopes and Dreams track plays its opening once before looping. Replace a track in settings, or clear its field to turn it off. Because saved settings take priority, only new installs get these defaults. If you already have the extension, type the filename into the matching field to use it.

If your browser blocks autoplay, tap **Play Battle Music** in the floating audio controls during a battle.

## Combat Engine

The combat engine moves VOHAD's game rules out of the AI and into the extension. The AI still writes the story and judges how well your actions and defenses work; the engine does all the numbers, so HP, MERCY and items can't drift.

**Setup**
1. Import the **VOHAD v4 Engine - needs VOHAD Companion** preset from the [Voyage of Hopes and Dreams](https://github.com/deiomo/VoyageOfHopesAndDreams) repository and select it. The classic preset does not write engine tags.
2. Open **Extensions → VOHAD Companion → Combat Engine** and tick **Enable combat engine**.
3. Optional: set the starting max HP and currency name, and tick **No game over on party wipe** if a lost fight should end in DEFEAT instead.
4. Turn off the old battle-screen regex scripts for this preset; the HUD replaces them.

**How a turn works**
- A battle HUD sits above the chat box: enemies with HP and MERCY bars, your party with whose turn it is, and FIGHT / ACT / ITEM / MERCY / ENV / SKIP buttons. Clicking an option sends the command; **Other…** lets you type your own ACT. Typing any action yourself still works.
- **ENV** shows the arena in both the player phase and the defense phase: usable objects, bystanders and factors (terrain, cover, lighting, hazards). Clicking one starts a message such as `ENV (Awning pole): ` for you to finish. The AI keeps the arena up to date with `VOHD_ENV`.
- Party members act one at a time (PC first, then companions). After the last one, the enemies attack; describe your defense and send.
- Before every reply the AI receives a short engine block with the true state and exactly what to do this reply. It ends its reply with small hidden tags (`<!-- VOHD_ACT {...} -->`), and the engine rolls the dice and applies the results.
- The results appear under each AI message (damage, MERCY gains, items, LV ups, rewards). Engine notes in italics point out tags the engine had to ignore.
- Swipes, edits and deleted messages are handled: the engine rebuilds the state from the chat each time, and dice are tied to the message, so results don't change when you reload.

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

**Stop / Reset Battle** in the wand menu also ends the engine's battle.

**Developing:** the rules live in `modules/engine/` with no SillyTavern imports. Run the tests with `npm test` (Node 20+).
