import { executeSlashCommandsWithOptions } from '../../../../slash-commands.js';
import { extension_settings } from '../../../../extensions.js';

let activeMode = 'story'; // 'story' | 'combat'
let activeProfileName = null;
let failedProfileName = null;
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
    const profileName = targetMode === 'combat'
        ? (settings.modelSwitcher.combatProfile || 'Combat').trim()
        : (settings.modelSwitcher.storyProfile || 'Story').trim();

    if (!profileName) return;

    pendingSwitch = pendingSwitch.then(async () => {
        if (activeMode === targetMode && (!activeProfileName || activeProfileName === profileName)) return;

        try {
            const profiles = extension_settings.connectionManager?.profiles;
            if (!profiles?.some((profile) => profile.name === profileName)) {
                throw new Error('No Connection Profile has that name.');
            }
            const result = await executeSlashCommandsWithOptions(`/profile ${profileName}`, {
                handleParserErrors: false,
            });
            if (result?.isAborted || result?.pipe !== profileName) {
                throw new Error('SillyTavern did not confirm the requested profile.');
            }
            activeMode = targetMode;
            activeProfileName = profileName;
            failedProfileName = null;
            console.log(`[VOHAD Companion] Switched Connection Profile -> ${profileName}`);
            if (settings.modelSwitcher.showToast && typeof toastr !== 'undefined') {
                toastr.info(`Switched profile to ${profileName}`, 'VOHAD Companion', { timeOut: 2500 });
            }
        } catch (err) {
            if (failedProfileName !== profileName) {
                failedProfileName = profileName;
                console.error(`[VOHAD Companion] Failed to switch profile to "${profileName}":`, err);
                if (typeof toastr !== 'undefined') {
                    toastr.warning(`Could not switch to "${profileName}". Check the Connection Profile name in VOHAD Companion.`, 'VOHAD Companion');
                }
            }
        }
    });
    return pendingSwitch;
}

export function resetProfileState() {
    activeMode = 'story';
    activeProfileName = null;
    failedProfileName = null;
}
