import { executeSlashCommandsWithOptions } from '../../../../slash-commands.js';

let activeMode = 'story'; // 'story' | 'combat'

export async function updateProfileForState(state, settings) {
    if (!settings.enabled || !settings.modelSwitcher.enabled) {
        return;
    }

    const { inCombat, battleClass } = state;
    const keepStoryClasses = settings.modelSwitcher.keepStoryClasses || [];

    let targetMode = 'story';
    if (inCombat && !keepStoryClasses.includes(battleClass)) {
        targetMode = 'combat';
    }

    await switchProfile(targetMode, settings);
}

export async function switchProfile(targetMode, settings) {
    if (activeMode === targetMode) return;

    const profileName = targetMode === 'combat'
        ? (settings.modelSwitcher.combatProfile || 'Combat').trim()
        : (settings.modelSwitcher.storyProfile || 'Story').trim();

    if (!profileName) return;

    activeMode = targetMode;

    try {
        await executeSlashCommandsWithOptions(`/profile ${profileName}`, {
            showOutput: false,
        });
        console.log(`[VOHAD Companion] Switched Connection Profile -> ${profileName}`);
        if (settings.modelSwitcher.showToast && typeof toastr !== 'undefined') {
            toastr.info(`Switched profile to ${profileName}`, 'VOHAD Companion', { timeOut: 2500 });
        }
    } catch (err) {
        console.error(`[VOHAD Companion] Failed to switch profile to "${profileName}":`, err);
    }
}

export function resetProfileState() {
    activeMode = 'story';
}
