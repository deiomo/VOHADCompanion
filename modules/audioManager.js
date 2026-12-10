// Resolve relative to this module so it works whatever folder SillyTavern installed the extension into.
const BASE_AUDIO_PATH = new URL('../audio', import.meta.url).pathname;

let bgm = new Audio();
bgm.loop = true;

let currentTrackUrl = null;
let fadeInterval = null;
let isMuted = false;
let pillEl = null;
const activeCues = new Set();

function resolveUrl(url) {
    if (typeof url !== 'string') return '';
    const trimmed = url.trim();
    if (!trimmed) return '';
    if (/^(https?:\/\/|\/|data:)/i.test(trimmed)) {
        return trimmed;
    }
    return `${BASE_AUDIO_PATH}/${trimmed}`;
}

function getEffectiveVolume(settings) {
    if (isMuted || settings.audio.muted) return 0;
    const v = Number(settings.audio.volume);
    return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.5;
}

function fadeAudio(audioEl, targetVol, durationMs = 600, onComplete = null) {
    if (fadeInterval) {
        clearInterval(fadeInterval);
        fadeInterval = null;
    }

    const startVol = audioEl.volume;
    const steps = 15;
    const stepTime = Math.max(16, Math.floor(durationMs / steps));
    let currentStep = 0;

    fadeInterval = setInterval(() => {
        currentStep++;
        const progress = Math.min(1, currentStep / steps);
        audioEl.volume = Math.max(0, Math.min(1, startVol + (targetVol - startVol) * progress));

        if (progress >= 1) {
            clearInterval(fadeInterval);
            fadeInterval = null;
            if (onComplete) onComplete();
        }
    }, stepTime);
}

async function playOneShot(url, settings) {
    const resolved = resolveUrl(url);
    if (!resolved) return;

    let sfx;
    try {
        sfx = new Audio(resolved);
        sfx.volume = getEffectiveVolume(settings);
        const release = () => activeCues.delete(sfx);
        sfx.addEventListener('ended', release, { once: true });
        sfx.addEventListener('error', release, { once: true });
        activeCues.add(sfx);
        await sfx.play();
    } catch (error) {
        activeCues.delete(sfx);
        if (error?.name !== 'NotAllowedError' && error?.name !== 'AbortError') {
            console.warn('[VOHAD Companion] Could not play a battle sound cue.', error);
        }
    }
}

function ensureAudioPill(settings, onSettingsChange) {
    if (pillEl) return pillEl;

    pillEl = document.createElement('div');
    pillEl.id = 'vohad-audio-pill';
    pillEl.className = 'vohad-audio-pill hidden';
    pillEl.innerHTML = `
        <button type="button" class="vohad-pill-play" hidden>Play Battle Music</button>
        <button type="button" class="vohad-pill-mute" title="Mute / Unmute Battle Audio">🔊</button>
        <input type="range" class="vohad-pill-vol" min="0" max="1" step="0.05" value="${settings.audio.volume}">
    `;

    const muteBtn = pillEl.querySelector('.vohad-pill-mute');
    const volSlider = pillEl.querySelector('.vohad-pill-vol');
    const playBtn = pillEl.querySelector('.vohad-pill-play');

    playBtn.addEventListener('click', () => {
        if (currentTrackUrl) startBgm(settings);
    });

    muteBtn.addEventListener('click', () => {
        isMuted = !isMuted;
        settings.audio.muted = isMuted;
        muteBtn.textContent = isMuted ? '🔇' : '🔊';
        bgm.volume = getEffectiveVolume(settings);
        if (onSettingsChange) onSettingsChange();
    });

    volSlider.addEventListener('input', (e) => {
        const val = parseFloat(e.target.value);
        settings.audio.volume = val;
        if (val > 0 && isMuted) {
            isMuted = false;
            settings.audio.muted = false;
            muteBtn.textContent = '🔊';
        }
        bgm.volume = getEffectiveVolume(settings);
        if (onSettingsChange) onSettingsChange();
    });

    document.body.appendChild(pillEl);
    return pillEl;
}

function syncPillVisibility(visible, settings, onSettingsChange) {
    const el = ensureAudioPill(settings, onSettingsChange);
    el.classList.toggle('hidden', !visible);
    const muteBtn = el.querySelector('.vohad-pill-mute');
    const volSlider = el.querySelector('.vohad-pill-vol');
    if (muteBtn) muteBtn.textContent = (isMuted || settings.audio.muted) ? '🔇' : '🔊';
    if (volSlider) volSlider.value = String(settings.audio.volume);
}

async function startBgm(settings, fadeMs = 0) {
    const trackUrl = currentTrackUrl;
    const source = bgm.src;
    const playBtn = pillEl.querySelector('.vohad-pill-play');
    try {
        bgm.volume = fadeMs ? 0 : getEffectiveVolume(settings);
        // Some browsers start playback without returning a promise.
        await bgm.play();
        if (currentTrackUrl !== trackUrl || bgm.src !== source) return;
        playBtn.hidden = !bgm.paused;
        if (fadeMs && !bgm.paused) fadeAudio(bgm, getEffectiveVolume(settings), fadeMs);
    } catch (error) {
        if (currentTrackUrl !== trackUrl || bgm.src !== source || error?.name === 'AbortError') return;
        if (error?.name !== 'NotAllowedError' && playBtn.hidden) {
            console.warn('[VOHAD Companion] Could not play the battle track.', error);
            if (typeof toastr !== 'undefined') {
                toastr.warning('Could not play the battle track. Check the uploaded file or audio URL.', 'VOHAD Companion');
            }
        }
        playBtn.hidden = false;
    }
}

export function updateAudioForState(state, prevState, settings, onSettingsChange) {
    if (!settings.enabled || !settings.audio.enabled) {
        stopAllAudio();
        return;
    }

    isMuted = Boolean(settings.audio.muted);

    if (state.inCombat) {
        // Play encounter SFX when transitioning from out-of-combat -> in-combat
        if (!prevState.inCombat && settings.audio.cues.encounter) {
            playOneShot(settings.audio.cues.encounter, settings);
        }

        const classTracks = settings.audio.tracks || {};
        const desiredRaw = classTracks[state.battleClass] || classTracks['NORMAL BATTLE'] || '';
        const desiredUrl = resolveUrl(desiredRaw);

        if (desiredUrl && desiredUrl !== currentTrackUrl) {
            currentTrackUrl = desiredUrl;
            syncPillVisibility(true, settings, onSettingsChange);
            pillEl.querySelector('.vohad-pill-play').hidden = true;

            if (!bgm.paused && bgm.src) {
                fadeAudio(bgm, 0, 350, () => {
                    bgm.src = desiredUrl;
                    startBgm(settings, 500);
                });
            } else {
                bgm.src = desiredUrl;
                startBgm(settings, 600);
            }
        } else if (desiredUrl && bgm.paused) {
            syncPillVisibility(true, settings, onSettingsChange);
            startBgm(settings);
        }
    } else {
        // Combat ended or not in combat
        if (prevState.inCombat) {
            stopBgm(true);
            if (state.isGameOver && settings.audio.cues.gameOver) {
                playOneShot(settings.audio.cues.gameOver, settings);
            } else if (state.isResult && settings.audio.cues.victory) {
                playOneShot(settings.audio.cues.victory, settings);
            }
        } else {
            stopBgm(false);
        }
        syncPillVisibility(false, settings, onSettingsChange);
    }
}

export function applyVolumeFromSettings(settings) {
    isMuted = Boolean(settings.audio.muted);
    bgm.volume = getEffectiveVolume(settings);
    if (pillEl) {
        const muteBtn = pillEl.querySelector('.vohad-pill-mute');
        const volSlider = pillEl.querySelector('.vohad-pill-vol');
        if (muteBtn) muteBtn.textContent = isMuted ? '🔇' : '🔊';
        if (volSlider) volSlider.value = String(settings.audio.volume);
    }
}

export function stopBgm(fadeOut = true) {
    currentTrackUrl = null;
    if (!fadeOut) {
        clearInterval(fadeInterval);
        fadeInterval = null;
    }
    if (bgm.paused) return;

    if (fadeOut) {
        fadeAudio(bgm, 0, 500, () => {
            bgm.pause();
            bgm.currentTime = 0;
        });
    } else {
        bgm.pause();
        bgm.currentTime = 0;
    }
}

export function stopAllAudio() {
    stopBgm(false);
    for (const cue of activeCues) cue.pause();
    activeCues.clear();
    if (pillEl) {
        pillEl.classList.add('hidden');
    }
}
