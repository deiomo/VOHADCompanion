// Pure setup check: compares the extension's settings with the current Chat Completion
// preset and the Connection Profiles, and lists what to fix. No SillyTavern imports (tested).

const SHEETS = [
    { id: '66213205-f9c3-42c9-8124-52a6ac14170a', name: /scene sheet/i, label: 'Scene Sheet' },
    { id: 'ca50a0b5-61fc-4807-b4ac-b2f41f5e7792', name: /a-life world tracker/i, label: 'A-Life World Tracker' },
    { id: 'vohd-rule-extra-sheets', name: /npc, location & news sheets/i, label: 'NPC, Location & News Sheets' },
];
const COMPANION_TRACKERS = { id: 'vohd-rule-companion-trackers', name: /world trackers by vohad companion/i };
const ENCOUNTERS = { id: 'vohd-rule-encounters', name: /^\W*encounters\b/i };
const DOL = /horny enemies|degrees of lewdity/i;

/** The old frequency prompts roll their own dice ({{roll 1d100}}) for random encounters. */
function isOldDicePrompt(prompt) {
    return /\{\{roll[: ]+1?d100\}\}/i.test(prompt.content ?? '') && /random encounter/i.test(prompt.content ?? '');
}

function findPrompt(prompts, { id, name }) {
    // Match on the name too: the Basic preset reuses some identifiers for other prompts.
    return prompts.find((p) => p.identifier === id && (!name || name.test(p.name ?? '')))
        ?? prompts.find((p) => name && name.test(p.name ?? ''));
}

/** The Fancy preset's "Engine Tags" rule, found by name or by what it asks for. */
function findEngineTags(prompts) {
    return prompts.find((p) => /engine tags/i.test(p.name ?? ''))
        ?? prompts.find((p) => /VOHD_[A-Z]+ \{/.test(p.content ?? '') && /\[VOHAD ENGINE\]/.test(p.content ?? ''));
}

/** Random encounters (rolled by the engine) and the Horny Enemies / DOL mode. */
function checkEncounters(settings, prompts, { ok, warn, info }) {
    const enc = settings.engine?.encounters ?? {};
    const encountersOn = (enc.mode ?? 'anywhere') !== 'off';
    const oldDice = prompts.filter((p) => p.enabled && isOldDicePrompt(p));
    const rule = findPrompt(prompts, ENCOUNTERS);
    if (encountersOn) {
        if (oldDice.length) warn(`The preset still rolls its own random encounters (${oldDice.map((p) => p.name?.trim()).join(', ')}), so encounters get rolled twice. Re-import the latest Fancy preset, or turn ${oldDice.length > 1 ? 'those prompts' : 'that prompt'} off.`);
        if (rule && !rule.enabled) warn('Random encounters are on, but the preset\'s "Encounters" prompt is off. Turn it on so the AI starts the fights the engine rolls.');
        if (!rule && !oldDice.length) info('This copy of the preset has no "Encounters" prompt. Re-import the latest Fancy preset so the AI knows the engine rolls encounters.');
        if (rule?.enabled && !oldDice.length) ok('Random encounters are rolled by the engine.');
    } else if (oldDice.length) {
        info('Random encounters are off in VOHAD Companion, so the preset\'s own encounter rolls are used.');
    } else {
        info('Random encounters are off: only fights the story starts will happen.');
    }

    const dolPrompt = prompts.find((p) => DOL.test(p.name ?? ''));
    const dol = dolPrompt?.enabled ? dolPrompt : null;
    const nsfw = settings.engine?.nsfw ?? {};
    if (!dol && !nsfw.enabled) return;
    if (!settings.engine?.noGameOver) warn('Horny Enemies / DOL mode needs "No game over on party wipe": turn it on under Combat Engine.');
    if (dol && !nsfw.enabled) warn('The preset\'s Horny Enemies / DOL prompt is on, but NSFW Battles are off in VOHAD Companion, so no themes or male/female foes are rolled. Turn on "Enable NSFW battles".');
    if (nsfw.enabled && dolPrompt && !dol) warn('NSFW Battles are on, but the preset\'s Horny Enemies / DOL prompt is off, so the AI gets themes without the NSFW rules. Turn that prompt on.');
    if (nsfw.enabled && !encountersOn) warn('NSFW Battles roll their themes with random encounters, which are off. Pick how often under Random Encounters.');
    if (dol && encountersOn && /\{\{random::/i.test(dol.content ?? '')) warn('This copy of the Horny Enemies / DOL prompt still rolls its own theme on every reply, so the theme changes mid-fight. Re-import the latest Fancy preset.');
    if (nsfw.enabled && dol && encountersOn) ok('NSFW battles: themes and male/female foes are rolled once per random encounter.');
}

/**
 * @param {object} input
 * @param {object} input.settings the extension's settings
 * @param {string} input.mainApi SillyTavern's main API ('openai' = Chat Completion)
 * @param {string} [input.presetName]
 * @param {{identifier: string, name?: string, content?: string, enabled: boolean}[]} input.prompts
 *   the preset's prompts that are in its prompt order, with their on/off state
 * @param {{id: string, name: string}[]} input.profiles Connection Profiles
 * @returns {{level: 'ok'|'warn'|'info', text: string}[]}
 */
export function checkSetup({ settings, mainApi, presetName = '', prompts = [], profiles = [] }) {
    const out = [];
    const ok = (text) => out.push({ level: 'ok', text });
    const warn = (text) => out.push({ level: 'warn', text });
    const info = (text) => out.push({ level: 'info', text });

    if (!settings?.enabled) {
        warn('VOHAD Companion is turned off ("Enable VOHAD Companion" at the top of its settings).');
        return out;
    }

    if (mainApi && mainApi !== 'openai') {
        warn(`The VOHAD presets are Chat Completion presets, but the API is set to "${mainApi}". Pick Chat Completion in API Connections.`);
    } else {
        ok('API: Chat Completion.');
    }

    const engineOn = Boolean(settings.engine?.enabled);
    const worldOn = Boolean(settings.world?.enabled);
    const engineTags = findEngineTags(prompts);
    const isVohad = Boolean(engineTags) || prompts.some((p) => /^vohd-/.test(p.identifier ?? ''));
    const presetLabel = presetName ? `"${presetName}"` : 'The current preset';

    if (!isVohad) {
        warn(`${presetLabel} doesn't look like a VOHAD preset. Import "VOHAD v4 Fancy Version" and select it in the Chat Completion presets.`);
    } else {
        const fancy = Boolean(engineTags);
        ok(`Preset: ${presetName || 'VOHAD'} (${fancy ? 'Fancy' : 'Basic'}).`);

        // Combat engine ⇄ the preset's engine tags rule.
        if (!fancy) {
            if (engineOn) warn('The combat engine is on, but the Basic preset doesn\'t write engine tags, so nothing will be tracked. Use the Fancy preset, or turn the engine off.');
            else ok('Combat engine off, as the Basic preset expects.');
        } else if (engineOn && !engineTags.enabled) {
            warn(`The combat engine is on, but the preset's "${engineTags.name}" prompt is off. Turn it on, or the AI won't write the tags the engine reads.`);
        } else if (!engineOn && engineTags.enabled) {
            warn('The Fancy preset tells the AI to follow the engine, but the combat engine is off: battles will have no HP, MERCY or menus. Turn on "Enable combat engine".');
        } else if (engineOn) {
            ok('Combat engine on, and the preset\'s engine tags prompt is on.');
        } else {
            info('Combat engine and the engine tags prompt are both off.');
        }

        // World trackers ⇄ the preset's sheet prompts.
        const sheetsOn = SHEETS.map((sheet) => ({ sheet, prompt: findPrompt(prompts, sheet) }))
            .filter(({ prompt }) => prompt?.enabled)
            .map(({ prompt, sheet }) => prompt.name?.trim() || sheet.label);
        const companion = findPrompt(prompts, COMPANION_TRACKERS);
        if (worldOn) {
            if (sheetsOn.length) warn(`World trackers are on, but the story AI is still asked to write: ${sheetsOn.join(', ')}. Turn ${sheetsOn.length > 1 ? 'those prompts' : 'that prompt'} off to save tokens.`);
            if (companion && !companion.enabled) warn('Turn on the preset\'s "World Trackers by VOHAD Companion" prompt so the story AI knows the trackers are handled for it.');
            if (!companion && fancy) info('This copy of the preset has no "World Trackers by VOHAD Companion" prompt. Re-import the latest Fancy preset to get it.');
            if (!sheetsOn.length && (companion?.enabled || !companion)) ok('World trackers on, and the preset\'s own sheets are off.');
        } else if (companion?.enabled) {
            warn('The preset\'s "World Trackers by VOHAD Companion" prompt is on, but world trackers are off, so nothing updates the scene or NPCs. Turn on world trackers, or turn that prompt off and the sheet prompts back on.');
        } else {
            ok('World trackers off: the story AI writes the sheets itself.');
        }

        if (fancy && engineOn) checkEncounters(settings, prompts, { ok, warn, info });
    }

    // Connection Profiles.
    const byRef = (ref) => profiles.find((p) => p.id === ref) ?? profiles.find((p) => p.name === String(ref ?? '').trim());
    if (worldOn) {
        const ref = settings.world?.profile;
        if (!ref) ok('Tracker updates use the chat\'s current connection.');
        else if (!byRef(ref)) warn('The tracker connection profile no longer exists. Pick another one under World Trackers.');
        else ok(`Tracker updates use the "${byRef(ref).name}" profile.`);
    }
    const ms = settings.modelSwitcher;
    if (ms?.enabled) {
        if (!profiles.length) {
            warn('The model switcher is on, but there are no Connection Profiles. Make a Story and a Combat profile in API Connections, or turn the switcher off.');
        } else {
            const story = byRef(ms.storyProfile || 'Story');
            const combat = byRef(ms.combatProfile || 'Combat');
            if (!story) warn('The model switcher has no Story profile. Pick one under Model Switcher.');
            if (!combat) warn('The model switcher has no Combat profile. Pick one under Model Switcher.');
            if (story && combat) ok(`Model switcher: "${story.name}" for story, "${combat.name}" for combat.`);
        }
    }
    return out;
}
