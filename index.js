import { eventSource, event_types, getContext, saveSettingsDebounced } from '../../../../script.js';
import { extension_settings } from '../../../extensions.js';
import { updateProfileForState, resetProfileState } from './modules/profileSwitcher.js';
import { updateAudioForState, applyVolumeFromSettings, stopAllAudio } from './modules/audioManager.js';
import { updateVisualFxForState, clearVisualFx } from './modules/visualFx.js';

const EXTENSION_NAME = 'vohad-companion';
const EXTENSION_FOLDER = `scripts/extensions/third-party/${EXTENSION_NAME}`;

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
            'NORMAL BATTLE': '',
            'MINI-BOSS': '',
            'BOSS': '',
            'CLIMAX BATTLE': '',
            'BATTLE OF HOPES AND DREAMS': '',
        },
        cues: {
            encounter: '',
            victory: '',
            gameOver: '',
        },
    },
    visualFx: {
        enabled: true,
        encounterFlash: true,
        defenseShake: true,
        ambientOverlays: true,
    },
};

let currentState = {
    inCombat: false,
    isDefense: false,
    isResult: false,
    isGameOver: false,
    battleClass: null,
};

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
    if (!extension_settings[EXTENSION_NAME]) {
        extension_settings[EXTENSION_NAME] = structuredClone(DEFAULT_SETTINGS);
    } else {
        extension_settings[EXTENSION_NAME] = mergeDefaults(
            extension_settings[EXTENSION_NAME],
            DEFAULT_SETTINGS,
        );
    }
    return extension_settings[EXTENSION_NAME];
}

function parseCombatStateFromChat() {
    const { chat } = getContext();
    if (!chat || !chat.length) {
        return {
            inCombat: false,
            isDefense: false,
            isResult: false,
            isGameOver: false,
            battleClass: null,
        };
    }

    const lastMsg = chat[chat.length - 1]?.mes || '';
    const isPlayer = lastMsg.includes('<!-- VOHD_PLAYER_START -->');
    const isDefense = lastMsg.includes('<!-- VOHD_DEFENSE_START -->');
    const isResult = lastMsg.includes('<!-- VOHD_RESULT_START -->');
    const isGameOver = lastMsg.includes('<!-- game_over -->');

    if (isPlayer || isDefense) {
        const classMatch = lastMsg.match(/\[CLASS\]\s*\r?\n\s*([^\r\n]+)/i);
        const rawClass = classMatch ? classMatch[1].trim().toUpperCase() : 'NORMAL BATTLE';
        const battleClass = BATTLE_CLASSES.includes(rawClass) ? rawClass : 'NORMAL BATTLE';

        return {
            inCombat: true,
            isDefense,
            isResult: false,
            isGameOver: false,
            battleClass,
        };
    }

    return {
        inCombat: false,
        isDefense: false,
        isResult,
        isGameOver,
        battleClass: null,
    };
}

async function evaluateState() {
    const settings = getSettings();
    const prevState = { ...currentState };
    const nextState = parseCombatStateFromChat();
    currentState = nextState;

    await updateProfileForState(nextState, settings);
    updateAudioForState(nextState, prevState, settings, () => saveSettingsDebounced());
    updateVisualFxForState(nextState, prevState, settings);
}

async function handleChatChanged() {
    const settings = getSettings();
    stopAllAudio(settings);
    clearVisualFx();
    currentState = {
        inCombat: false,
        isDefense: false,
        isResult: false,
        isGameOver: false,
        battleClass: null,
    };
    await evaluateState();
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

    // Model Switcher
    bindCheckbox('#vohad_ms_enabled', () => settings.modelSwitcher.enabled, (v) => { settings.modelSwitcher.enabled = v; }, evaluateState);
    bindInput('#vohad_ms_story', () => settings.modelSwitcher.storyProfile, (v) => { settings.modelSwitcher.storyProfile = v; });
    bindInput('#vohad_ms_combat', () => settings.modelSwitcher.combatProfile, (v) => { settings.modelSwitcher.combatProfile = v; });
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

    // Visual FX
    bindCheckbox('#vohad_fx_enabled', () => settings.visualFx.enabled, (v) => { settings.visualFx.enabled = v; }, evaluateState);
    bindCheckbox('#vohad_fx_flash', () => settings.visualFx.encounterFlash, (v) => { settings.visualFx.encounterFlash = v; });
    bindCheckbox('#vohad_fx_shake', () => settings.visualFx.defenseShake, (v) => { settings.visualFx.defenseShake = v; });
    bindCheckbox('#vohad_fx_ambient', () => settings.visualFx.ambientOverlays, (v) => { settings.visualFx.ambientOverlays = v; }, evaluateState);
}

async function init() {
    getSettings();

    try {
        const res = await fetch(`/${EXTENSION_FOLDER}/settings.html`);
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
    eventSource.on(event_types.MESSAGE_SWIPED, evaluateState);
    eventSource.on(event_types.MESSAGE_DELETED, evaluateState);
    eventSource.on(event_types.CHAT_CHANGED, handleChatChanged);

    resetProfileState();
    console.log('[VOHAD Companion] Loaded.');
}

jQuery(async () => {
    await init();
});
