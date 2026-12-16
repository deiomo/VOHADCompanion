import { eventSource, event_types, saveSettingsDebounced } from '../../../../script.js';
import { extension_settings, getContext } from '../../../extensions.js';
import { getConnectionProfiles, resolveConnectionProfile, updateProfileForState, switchProfile, resetProfileState } from './modules/profileSwitcher.js';
import { updateAudioForState, applyVolumeFromSettings, stopAllAudio } from './modules/audioManager.js';
import { bindAudioUpload } from './modules/audioUpload.js';
import { DEFAULT_VISUAL_THEME, VISUAL_THEMES, resolveVisualTheme, updateVisualFxForState, clearVisualFx } from './modules/visualFx.js';
import { ENGINE_DEFAULTS, SHRINK_MODES, engineInterceptor, engineNpcInfo, gateRulePrompts, initEngine, openChatBattles, refreshEngine, redrawEngine, resetEngineBattle, resetHudWindow, setHudLayout } from './modules/combatEngine.js';
import { showSetupCheck } from './modules/setupCheck.js';
import { continueInNewChat } from './modules/carryOver.js';
import { showDebugInfo } from './modules/debugInfo.js';
import { NSFW_THEMES, VANILLA_THEME, migrateNsfwOff } from './modules/engine/nsfwThemes.js';
import { isSystemMessage } from './modules/engine/text.js';
import { WORLD_DEFAULTS, getWorldZone, initWorld, onWorldMessageReceived, refreshWorld, worldInterceptor } from './modules/worldTrackers.js';

const EXTENSION_NAME = 'vohad-companion';

const BATTLE_CLASSES = [
    'NORMAL BATTLE',
    'MINI-BOSS',
    'BOSS',
    'CLIMAX BATTLE',
    'BATTLE OF HOPES AND DREAMS',
];

const DEFAULT_SETTINGS = {
    enabled: true,
    modelSwitcher: {
        enabled: true,
        storyProfile: 'Story',
        combatProfile: 'Combat',
        keepStoryClasses: ['BOSS', 'CLIMAX BATTLE', 'BATTLE OF HOPES AND DREAMS'],
        showToast: false,
    },
    audio: {
        enabled: true,
        volume: 0.5,
        muted: false,
        tracks: {
            'NORMAL BATTLE': 'normal_battle.mp3',
            'MINI-BOSS': 'mini_boss.mp3',
            'BOSS': 'boss.mp3',
            'CLIMAX BATTLE': 'climax_battle.mp3',
            'BATTLE OF HOPES AND DREAMS': 'hopes_and_dreams.mp3',
        },
        cues: {
            encounter: '',
            victory: '',
            gameOver: '',
        },
    },
    visualFx: {
        enabled: true,
        theme: DEFAULT_VISUAL_THEME,
        encounterFlash: true,
        defenseShake: true,
        ambientOverlays: true,
        resultEffects: true,
        blackSides: true,
    },
    engine: { ...ENGINE_DEFAULTS },
    world: { ...WORLD_DEFAULTS },
};

const IDLE_STATE = {
    inCombat: false,
    isDefense: false,
    isResult: false,
    isGameOver: false,
    battleClass: null,
};

let currentState = IDLE_STATE;
const stoppedMessages = new WeakSet();

function mergeDefaults(target, defaults) {
    const result = { ...defaults, ...target };
    for (const key of Object.keys(defaults)) {
        if (
            defaults[key] &&
            typeof defaults[key] === 'object' &&
            !Array.isArray(defaults[key])
        ) {
            result[key] = mergeDefaults(target?.[key] || {}, defaults[key]);
        }
    }
    return result;
}

function getSettings() {
    const settings = extension_settings[EXTENSION_NAME] ||= structuredClone(DEFAULT_SETTINGS);
    // The drawer's event handlers keep a reference to this object.
    return Object.assign(settings, mergeDefaults(settings, DEFAULT_SETTINGS));
}

function parseCombatStateFromChat() {
    const { chat } = getContext();
    let combatState = null;

    for (let index = (chat?.length ?? 0) - 1; index >= 0; index--) {
        const message = chat[index];
        if (stoppedMessages.has(message)) break;
        if (!message?.mes || message.is_user || isSystemMessage(message)) continue;

        const text = message.mes;
        const isResult = /<!--\s*VOHD_RESULT_START\s*-->/i.test(text);
        const isGameOver = /<!--\s*game_over\s*-->/i.test(text);
        if (isResult || isGameOver) {
            return combatState ?? { ...IDLE_STATE, isResult, isGameOver };
        }

        const isDefense = /<!--\s*VOHD_DEFENSE_START\s*-->/i.test(text);
        if (!isDefense && !/<!--\s*VOHD_PLAYER_START\s*-->/i.test(text)) continue;

        // Keep the newest phase, looking farther back only if its class is missing.
        combatState ??= {
            ...IDLE_STATE, inCombat: true, isDefense, battleClass: 'NORMAL BATTLE',
        };
        const battleClass = text.match(/\[CLASS\]\s*\r?\n\s*([^\r\n]+)/i)?.[1].trim().toUpperCase();
        if (BATTLE_CLASSES.includes(battleClass)) {
            return { ...combatState, battleClass };
        }
    }

    return combatState ?? IDLE_STATE;
}

async function applyState(nextState, prevState = currentState) {
    const settings = getSettings();
    currentState = nextState;

    try {
        updateAudioForState(nextState, prevState, settings, () => saveSettingsDebounced());
    } catch (error) {
        console.error('[VOHAD Companion] Could not update battle audio.', error);
    }
    updateVisualFxForState(nextState, prevState, settings);
    await updateProfileForState(nextState, settings);
}

/** The engine's state when it is running this chat, else the preset's combat markers. */
function readCombatState() {
    return refreshEngine() ?? parseCombatStateFromChat();
}

async function evaluateState() {
    await applyState(readCombatState());
    refreshWorld();
}

async function restoreState() {
    const state = readCombatState();
    // Revisiting chat history restores the ongoing effects without replaying cues.
    await applyState(state, state);
    refreshWorld();
}

/** The manifest's generate_interceptor: the engine block, then the world block. */
async function vohadInterceptor(...args) {
    for (const step of [engineInterceptor, worldInterceptor]) {
        try {
            await step(...args);
        } catch (error) {
            console.error('[VOHAD Companion] Prompt step failed.', error);
        }
    }
}

async function handleChatChanged() {
    stopAllAudio();
    clearVisualFx();
    await restoreState();
}

async function stopBattle() {
    try {
        await resetEngineBattle();
    } catch (error) {
        console.error('[VOHAD Companion] Could not reset the engine battle.', error);
    }
    const { chat } = getContext();
    for (const message of chat ?? []) {
        if (message) stoppedMessages.add(message);
    }

    currentState = IDLE_STATE;
    stopAllAudio();
    clearVisualFx();
    return switchProfile('story', getSettings());
}

function addStopBattleButton() {
    const menu = document.getElementById('extensionsMenu');
    if (!menu) return;

    const button = document.createElement('button');
    button.id = 'vohad-stop-battle';
    button.type = 'button';
    button.className = 'flex-container flexGap5';
    button.innerHTML = `
        <i class="fa-solid fa-circle-stop fa-fw" aria-hidden="true"></i>
        <span>Stop / Reset Battle</span>
    `;
    button.addEventListener('click', stopBattle);
    menu.appendChild(button);

    const chat = document.createElement('button');
    chat.id = 'vohad-chat-battles';
    chat.type = 'button';
    chat.className = 'flex-container flexGap5';
    chat.innerHTML = `
        <i class="fa-solid fa-sliders fa-fw" aria-hidden="true"></i>
        <span>VOHAD: This Chat's Battles</span>
    `;
    chat.addEventListener('click', () => openChatBattles().catch((error) => console.error('[VOHAD Companion]', error)));
    menu.appendChild(chat);

    const carry = document.createElement('button');
    carry.id = 'vohad-continue-chat';
    carry.type = 'button';
    carry.className = 'flex-container flexGap5';
    carry.innerHTML = `
        <i class="fa-solid fa-forward fa-fw" aria-hidden="true"></i>
        <span>VOHAD: Continue in a New Chat</span>
    `;
    carry.addEventListener('click', () => continueInNewChat().catch((error) => console.error('[VOHAD Companion]', error)));
    menu.appendChild(carry);

    const debug = document.createElement('button');
    debug.id = 'vohad-debug-info';
    debug.type = 'button';
    debug.className = 'flex-container flexGap5';
    debug.innerHTML = `
        <i class="fa-solid fa-bug fa-fw" aria-hidden="true"></i>
        <span>VOHAD: Copy Debug Info</span>
    `;
    debug.addEventListener('click', () => showDebugInfo(getSettings).catch((error) => console.error('[VOHAD Companion]', error)));
    menu.appendChild(debug);
}

function bindProfileDropdowns(settings) {
    const dropdowns = document.querySelectorAll('.vohad-profile-select');

    const refresh = () => {
        const profiles = [...getConnectionProfiles()].sort((a, b) => a.name.localeCompare(b.name));
        for (const dropdown of dropdowns) {
            const key = dropdown.dataset.profileSetting;
            const savedChoice = settings.modelSwitcher[key];
            const selectedProfile = resolveConnectionProfile(savedChoice || DEFAULT_SETTINGS.modelSwitcher[key]);
            const placeholder = new Option(profiles.length ? 'Select a Connection Profile' : 'No Connection Profiles yet', '');
            placeholder.disabled = true;
            dropdown.replaceChildren(placeholder, ...profiles.map((profile) => new Option(profile.name, profile.id)));
            dropdown.value = selectedProfile?.id ?? '';
            dropdown.disabled = profiles.length === 0;

            if (selectedProfile && selectedProfile.id !== savedChoice) {
                settings.modelSwitcher[key] = selectedProfile.id;
                saveSettingsDebounced();
            }
        }
    };

    for (const dropdown of dropdowns) {
        dropdown.addEventListener('change', () => {
            settings.modelSwitcher[dropdown.dataset.profileSetting] = dropdown.value;
            saveSettingsDebounced();
        });
    }

    refresh();
    eventSource.on(event_types.APP_READY, refresh);
    eventSource.on(event_types.CONNECTION_PROFILE_CREATED, refresh);
    eventSource.on(event_types.CONNECTION_PROFILE_UPDATED, refresh);
    eventSource.on(event_types.CONNECTION_PROFILE_DELETED, refresh);
}

function bindWorldProfileDropdown(settings) {
    const dropdown = document.getElementById('vohad_world_profile');
    if (!dropdown) return;
    const refresh = () => {
        const profiles = [...getConnectionProfiles()].sort((a, b) => a.name.localeCompare(b.name));
        const same = new Option('Same as the chat (current connection)', '');
        dropdown.replaceChildren(same, ...profiles.map((profile) => new Option(profile.name, profile.id)));
        const exists = profiles.some((profile) => profile.id === settings.world.profile);
        if (settings.world.profile && !exists) {
            const missing = new Option('Missing profile (pick another)', settings.world.profile);
            missing.disabled = true;
            dropdown.append(missing);
        }
        dropdown.value = settings.world.profile ?? '';
    };
    dropdown.addEventListener('change', () => {
        settings.world.profile = dropdown.value;
        saveSettingsDebounced();
    });
    refresh();
    eventSource.on(event_types.APP_READY, refresh);
    eventSource.on(event_types.CONNECTION_PROFILE_CREATED, refresh);
    eventSource.on(event_types.CONNECTION_PROFILE_UPDATED, refresh);
    eventSource.on(event_types.CONNECTION_PROFILE_DELETED, refresh);
}

function bindSettingsUI() {
    const settings = getSettings();

    const bindCheckbox = (selector, getter, setter, onChange) => {
        const el = document.querySelector(selector);
        if (!el) return;
        el.checked = Boolean(getter());
        el.addEventListener('change', () => {
            setter(el.checked);
            saveSettingsDebounced();
            if (onChange) onChange();
        });
    };

    const bindInput = (selector, getter, setter, onChange) => {
        const el = document.querySelector(selector);
        if (!el) return;
        el.value = getter() ?? '';
        el.addEventListener('input', () => {
            setter(el.value);
            saveSettingsDebounced();
            if (onChange) onChange();
        });
    };

    // Master toggle
    bindCheckbox('#vohad_enabled', () => settings.enabled, (v) => { settings.enabled = v; }, evaluateState);
    document.getElementById('vohad_check')?.addEventListener('click', () => showSetupCheck(getSettings));
    document.getElementById('vohad_debug')?.addEventListener('click', () => showDebugInfo(getSettings).catch((error) => console.error('[VOHAD Companion]', error)));

    // Model Switcher
    bindCheckbox('#vohad_ms_enabled', () => settings.modelSwitcher.enabled, (v) => { settings.modelSwitcher.enabled = v; }, evaluateState);
    bindProfileDropdowns(settings);
    bindCheckbox('#vohad_ms_toast', () => settings.modelSwitcher.showToast, (v) => { settings.modelSwitcher.showToast = v; });

    document.querySelectorAll('.vohad-keep-story-class').forEach((cb) => {
        const cls = cb.dataset.class;
        cb.checked = settings.modelSwitcher.keepStoryClasses.includes(cls);
        cb.addEventListener('change', () => {
            const set = new Set(settings.modelSwitcher.keepStoryClasses);
            if (cb.checked) set.add(cls);
            else set.delete(cls);
            settings.modelSwitcher.keepStoryClasses = Array.from(set);
            saveSettingsDebounced();
            evaluateState();
        });
    });

    // Audio
    bindCheckbox('#vohad_audio_enabled', () => settings.audio.enabled, (v) => { settings.audio.enabled = v; }, evaluateState);
    bindCheckbox('#vohad_audio_muted', () => settings.audio.muted, (v) => { settings.audio.muted = v; }, () => applyVolumeFromSettings(settings));

    const volEl = document.querySelector('#vohad_audio_volume');
    const volLabel = document.querySelector('#vohad_audio_volume_val');
    if (volEl) {
        volEl.value = String(settings.audio.volume);
        if (volLabel) volLabel.textContent = `${Math.round(settings.audio.volume * 100)}%`;
        volEl.addEventListener('input', () => {
            settings.audio.volume = parseFloat(volEl.value);
            if (volLabel) volLabel.textContent = `${Math.round(settings.audio.volume * 100)}%`;
            applyVolumeFromSettings(settings);
            saveSettingsDebounced();
        });
    }

    document.querySelectorAll('.vohad-track-input').forEach((input) => {
        const cls = input.dataset.class;
        input.value = settings.audio.tracks[cls] || '';
        input.addEventListener('input', () => {
            settings.audio.tracks[cls] = input.value;
            saveSettingsDebounced();
        });
    });

    bindInput('#vohad_cue_encounter', () => settings.audio.cues.encounter, (v) => { settings.audio.cues.encounter = v; });
    bindInput('#vohad_cue_victory', () => settings.audio.cues.victory, (v) => { settings.audio.cues.victory = v; });
    bindInput('#vohad_cue_gameover', () => settings.audio.cues.gameOver, (v) => { settings.audio.cues.gameOver = v; });

    document.querySelectorAll('.vohad-track-input').forEach((input) => bindAudioUpload(input, evaluateState));
    document.querySelectorAll('.vohad-cue-input').forEach((input) => bindAudioUpload(input));

    // Visual FX
    bindCheckbox('#vohad_fx_enabled', () => settings.visualFx.enabled, (v) => { settings.visualFx.enabled = v; }, evaluateState);
    const themeSelect = document.getElementById('vohad_fx_theme');
    if (themeSelect) {
        themeSelect.replaceChildren(...Object.entries(VISUAL_THEMES).map(([id, label]) => new Option(label, id)));
        themeSelect.value = resolveVisualTheme(settings.visualFx.theme);
        themeSelect.addEventListener('change', () => {
            settings.visualFx.theme = resolveVisualTheme(themeSelect.value);
            saveSettingsDebounced();
            evaluateState();
        });
    }
    bindCheckbox('#vohad_fx_flash', () => settings.visualFx.encounterFlash, (v) => { settings.visualFx.encounterFlash = v; });
    bindCheckbox('#vohad_fx_shake', () => settings.visualFx.defenseShake, (v) => { settings.visualFx.defenseShake = v; });
    bindCheckbox('#vohad_fx_ambient', () => settings.visualFx.ambientOverlays, (v) => { settings.visualFx.ambientOverlays = v; }, evaluateState);
    bindCheckbox('#vohad_fx_result', () => settings.visualFx.resultEffects, (v) => { settings.visualFx.resultEffects = v; });
    bindCheckbox('#vohad_fx_sides', () => settings.visualFx.blackSides, (v) => { settings.visualFx.blackSides = v; }, evaluateState);

    // Combat engine
    bindCheckbox('#vohad_engine_enabled', () => settings.engine.enabled, (v) => { settings.engine.enabled = v; }, handleChatChanged);
    bindCheckbox('#vohad_engine_send', () => settings.engine.sendOnClick, (v) => { settings.engine.sendOnClick = v; });
    bindCheckbox('#vohad_engine_nogameover', () => settings.engine.noGameOver, (v) => { settings.engine.noGameOver = v; }, evaluateState);
    bindCheckbox('#vohad_engine_results', () => settings.engine.showResults, (v) => { settings.engine.showResults = v; }, evaluateState);
    bindCheckbox('#vohad_engine_battlebox', () => settings.engine.battleBox, (v) => { settings.engine.battleBox = v; }, evaluateState);
    bindCheckbox('#vohad_engine_keyboard', () => settings.engine.keyboard, (v) => { settings.engine.keyboard = v; }, redrawEngine);
    bindCheckbox('#vohad_engine_choices', () => settings.engine.storyChoices !== false, (v) => { settings.engine.storyChoices = v; }, redrawEngine);
    bindCheckbox('#vohad_engine_trim_rules', () => settings.engine.trimRules !== false, (v) => { settings.engine.trimRules = v; }, () => {});
    const layoutSelect = document.getElementById('vohad_engine_layout');
    if (layoutSelect) {
        layoutSelect.value = settings.engine.hudLayout === 'floating' ? 'floating' : 'docked';
        layoutSelect.addEventListener('change', () => setHudLayout(layoutSelect.value));
    }
    document.getElementById('vohad_engine_layout_reset')?.addEventListener('click', () => resetHudWindow());
    const shrinkSelect = document.getElementById('vohad_engine_shrink');
    if (shrinkSelect) {
        shrinkSelect.value = SHRINK_MODES.includes(settings.engine.shrinkWhileWriting) ? settings.engine.shrinkWhileWriting : ENGINE_DEFAULTS.shrinkWhileWriting;
        shrinkSelect.addEventListener('change', () => {
            settings.engine.shrinkWhileWriting = shrinkSelect.value;
            saveSettingsDebounced();
            redrawEngine();
        });
    }
    bindInput('#vohad_engine_maxhp', () => settings.engine.baseMaxHp, (v) => { settings.engine.baseMaxHp = Math.max(1, Math.min(999, parseInt(v, 10) || ENGINE_DEFAULTS.baseMaxHp)); }, evaluateState);
    bindInput('#vohad_engine_currency', () => settings.engine.currency, (v) => { settings.engine.currency = v.trim() || ENGINE_DEFAULTS.currency; }, evaluateState);
    bindInput('#vohad_engine_depth', () => settings.engine.depth, (v) => { settings.engine.depth = Math.max(0, Math.min(4, parseInt(v, 10) || 0)); }, evaluateState);

    // Random encounters (stored under the engine's settings)
    const enc = () => settings.engine.encounters;
    const modeSelect = document.getElementById('vohad_enc_mode');
    const customBox = document.querySelector('.vohad-enc-custom');
    const showCustom = () => customBox?.classList.toggle('displayNone', enc().mode !== 'custom');
    if (modeSelect) {
        modeSelect.value = enc().mode;
        if (!modeSelect.value) modeSelect.value = ENGINE_DEFAULTS.encounters.mode;
        modeSelect.addEventListener('change', () => {
            enc().mode = modeSelect.value;
            saveSettingsDebounced();
            showCustom();
            evaluateState();
        });
    }
    showCustom();
    const intIn = (value, min, max, fallback) => {
        const number = parseInt(value, 10);
        return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
    };
    bindInput('#vohad_enc_chance', () => enc().chance, (v) => { enc().chance = intIn(v, 0, 100, ENGINE_DEFAULTS.encounters.chance); }, evaluateState);
    bindCheckbox('#vohad_enc_anywhere', () => enc().anywhere, (v) => { enc().anywhere = v; }, evaluateState);
    bindInput('#vohad_enc_cooldown', () => enc().cooldown, (v) => { enc().cooldown = intIn(v, 0, 50, ENGINE_DEFAULTS.encounters.cooldown); }, evaluateState);
    bindCheckbox('#vohad_enc_gender', () => enc().pickGender, (v) => { enc().pickGender = v; }, evaluateState);
    bindInput('#vohad_enc_themes', () => enc().themes, (v) => { enc().themes = v; }, evaluateState);

    // NSFW battles (stored under the engine's settings)
    const nsfw = () => settings.engine.nsfw;
    const showNsfw = () => {
        const on = Boolean(nsfw().enabled);
        document.querySelector('.vohad-nsfw-body')?.classList.toggle('vohad-dim', !on);
        document.querySelector('.vohad-enc-general')?.classList.toggle('displayNone', on);
        document.querySelector('.vohad-enc-nsfw-note')?.classList.toggle('displayNone', !on);
    };
    bindCheckbox('#vohad_nsfw_enabled', () => nsfw().enabled, (v) => { nsfw().enabled = v; }, () => { showNsfw(); evaluateState(); });
    const femaleEl = document.getElementById('vohad_nsfw_female');
    const femaleLabel = document.getElementById('vohad_nsfw_female_val');
    const showFemale = () => {
        const female = Number(nsfw().female ?? 50);
        if (femaleLabel) femaleLabel.textContent = `${female}% female · ${100 - female}% male`;
    };
    if (femaleEl) {
        femaleEl.value = String(nsfw().female ?? 50);
        femaleEl.addEventListener('input', () => {
            nsfw().female = intIn(femaleEl.value, 0, 100, 50);
            showFemale();
            saveSettingsDebounced();
            evaluateState();
        });
    }
    showFemale();
    // A theme unticked under an old name stays unticked under its new one.
    if (Array.isArray(nsfw().off)) {
        const migrated = migrateNsfwOff(nsfw().off);
        if (migrated.join('\n') !== nsfw().off.join('\n')) {
            nsfw().off = migrated;
            saveSettingsDebounced();
        }
    }
    const list = document.getElementById('vohad_nsfw_list');
    const count = document.getElementById('vohad_nsfw_count');
    const showCount = () => {
        const off = new Set(nsfw().off ?? []);
        if (count) count.textContent = `${NSFW_THEMES.filter((t) => !off.has(t.text)).length} of ${NSFW_THEMES.length} on`;
    };
    const setOff = (off) => {
        nsfw().off = [...off];
        saveSettingsDebounced();
        showCount();
        evaluateState();
    };
    if (list) {
        const off = new Set(nsfw().off ?? []);
        list.replaceChildren(...NSFW_THEMES.map((theme) => {
            const label = document.createElement('label');
            label.className = 'checkbox_label vohad-nsfw-theme';
            const box = document.createElement('input');
            box.type = 'checkbox';
            box.checked = !off.has(theme.text);
            box.dataset.theme = theme.text;
            box.addEventListener('change', () => {
                const current = new Set(nsfw().off ?? []);
                if (box.checked) current.delete(theme.text);
                else current.add(theme.text);
                setOff(current);
            });
            const text = document.createElement('span');
            text.textContent = theme.text === VANILLA_THEME ? `${theme.text} ×${theme.weight}` : theme.text;
            label.append(box, text);
            return label;
        }));
    }
    const tickAll = (on) => {
        list?.querySelectorAll('input[type="checkbox"]').forEach((box) => { box.checked = on; });
        setOff(on ? [] : NSFW_THEMES.map((t) => t.text));
    };
    document.getElementById('vohad_nsfw_all')?.addEventListener('click', () => tickAll(true));
    document.getElementById('vohad_nsfw_none')?.addEventListener('click', () => tickAll(false));
    showCount();
    bindInput('#vohad_nsfw_mine', () => nsfw().mine, (v) => { nsfw().mine = v; }, evaluateState);
    showNsfw();

    // World trackers
    const clampInt = (value, min, max, fallback) => {
        const number = parseInt(value, 10);
        return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
    };
    bindCheckbox('#vohad_world_enabled', () => settings.world.enabled, (v) => { settings.world.enabled = v; }, refreshWorld);
    bindInput('#vohad_world_frequency', () => settings.world.frequency, (v) => { settings.world.frequency = clampInt(v, 0, 50, WORLD_DEFAULTS.frequency); }, refreshWorld);
    bindWorldProfileDropdown(settings);
    bindInput('#vohad_world_context', () => settings.world.contextMessages, (v) => { settings.world.contextMessages = clampInt(v, 1, 30, WORLD_DEFAULTS.contextMessages); });
    bindInput('#vohad_world_tokens', () => settings.world.maxTokens, (v) => { settings.world.maxTokens = clampInt(v, 200, 16000, WORLD_DEFAULTS.maxTokens); });
    bindCheckbox('#vohad_world_inject', () => settings.world.injectPrompt, (v) => { settings.world.injectPrompt = v; }, refreshWorld);
    bindInput('#vohad_world_depth', () => settings.world.depth, (v) => { settings.world.depth = clampInt(v, 0, 10, WORLD_DEFAULTS.depth); }, refreshWorld);
    bindCheckbox('#vohad_world_wait', () => settings.world.waitForUpdate, (v) => { settings.world.waitForUpdate = v; });
    bindCheckbox('#vohad_world_sheets', () => settings.world.readSheets, (v) => { settings.world.readSheets = v; }, refreshWorld);
    bindCheckbox('#vohad_world_bar', () => settings.world.showBar, (v) => { settings.world.showBar = v; }, refreshWorld);
    bindCheckbox('#vohad_world_pixel', () => settings.world.pixelStyle, (v) => { settings.world.pixelStyle = v; }, refreshWorld);
}

async function init() {
    getSettings();
    initEngine(getSettings, { onCheck: () => showSetupCheck(getSettings), zone: getWorldZone, continueChat: continueInNewChat, debug: () => showDebugInfo(getSettings) });
    initWorld(getSettings, { inCombat: () => Boolean(currentState.inCombat), npcInfo: engineNpcInfo });
    globalThis.vohadInterceptor = vohadInterceptor;
    addStopBattleButton();

    try {
        const res = await fetch(new URL('./settings.html', import.meta.url));
        if (res.ok) {
            const html = await res.text();
            const container = document.getElementById('extensions_settings');
            if (container) {
                container.insertAdjacentHTML('beforeend', html);
                bindSettingsUI();
            }
        }
    } catch (err) {
        console.error('[VOHAD Companion] Failed to load settings.html:', err);
    }

    eventSource.on(event_types.MESSAGE_RECEIVED, evaluateState);
    eventSource.on(event_types.MESSAGE_RECEIVED, onWorldMessageReceived);
    eventSource.on(event_types.MESSAGE_SWIPED, evaluateState);
    eventSource.on(event_types.MESSAGE_DELETED, restoreState);
    eventSource.on(event_types.CHAT_CHANGED, handleChatChanged);
    if (event_types.CHAT_COMPLETION_PROMPT_READY) eventSource.on(event_types.CHAT_COMPLETION_PROMPT_READY, gateRulePrompts);
    eventSource.on(event_types.MESSAGE_EDITED, evaluateState);
    eventSource.on(event_types.MESSAGE_SWIPE_DELETED, evaluateState);
    eventSource.on(event_types.CHARACTER_MESSAGE_RENDERED, evaluateState);
    eventSource.on(event_types.USER_MESSAGE_RENDERED, redrawEngine);
    eventSource.on(event_types.MESSAGE_UPDATED, redrawEngine);
    eventSource.on(event_types.MORE_MESSAGES_LOADED, redrawEngine);

    resetProfileState();
    console.log('[VOHAD Companion] Loaded.');
}

jQuery(async () => {
    await init();
});
