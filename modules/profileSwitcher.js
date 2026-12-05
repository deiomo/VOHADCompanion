import { executeSlashCommandsWithOptions } from '../../../../slash-commands.js';

let activeMode = 'story'; // 'story' | 'combat'
let pendingSwitch = Promise.resolve();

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

export function switchProfile(targetMode, settings) {
    if (activeMode === targetMode) return pendingSwitch;

    const profileName = targetMode === 'combat'
        ? (settings.modelSwitcher.combatProfile || 'Combat').trim()
        : (settings.modelSwitcher.storyProfile || 'Story').trim();

    if (!profileName) return;

    activeMode = targetMode;

    pendingSwitch = pendingSwitch.then(async () => {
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
    });
    return pendingSwitch;
}

export function resetProfileState() {
    activeMode = 'story';
}
