# VOHAD Companion

A SillyTavern third-party extension built for the **Voyage of Hopes and Dreams (VOHAD)** preset.

## Features
- **Automatic Model Switching:** Swaps to a faster Connection Manager Profile when combat starts and restores your main Story profile when combat ends (with optional per-class exceptions for Boss / Climax / Hopes & Dreams fights).
- **Battle Music & SFX:** Plays looping battle tracks per `[CLASS]` with smooth fades, plus optional Encounter, Victory, and Game Over cues and a floating volume/mute pill.
- **Cosmetic Visual FX:** Choose Undertale (default) or Starfall for themed encounter flashes, Defense Phase shakes, and class-specific ambient overlays.

## Installation in SillyTavern
1. Open SillyTavern → **Extensions** (stacked blocks icon) → **Install extension**.
2. Paste this repository's GitHub URL and click **Save**.
3. Open **Extensions → VOHAD Companion** to configure your Connection Profiles, audio tracks, and visual FX toggles.

In **Model Switcher**, select your existing SillyTavern profiles from the **Story Profile** and **Combat Profile** dropdowns. Create new profiles in SillyTavern's **API Connections** menu.

Use **Stop / Reset Battle** in the wand menu beside the chat box to stop battle audio and effects and return to the Story profile if Companion switched you to Combat. A new combat marker in a later message can start the effects again.

Under **Extensions → VOHAD Companion → Battle Music & SFX**, click **Upload** next to a battle track or cue to choose an audio file up to 50 MB. SillyTavern stores the file in your user data and saves it in that slot. You can also enter a URL or a filename from the extension's `audio/` folder.

**Normal Battle**, **Mini-Boss**, **Boss**, and **Climax Battle** come with default tracks, `audio/normal_battle.mp3`, `audio/mini_boss.mp3`, `audio/boss.mp3`, and `audio/climax_battle.mp3`, trimmed to loop cleanly. Battle classes without their own track use the Normal Battle track. Replace a track in settings, or clear its field to turn it off. Because saved settings take priority, only new installs get these defaults. If you already have the extension, type the filename into the matching field to use it.

If your browser blocks autoplay, tap **Play Battle Music** in the floating audio controls during a battle.
