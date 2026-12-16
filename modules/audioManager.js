// Resolve relative to this module so it works whatever folder SillyTavern installed the extension into.
const BASE_AUDIO_PATH = new URL('../audio', import.meta.url).pathname;

// Bundled tracks whose intro plays once before a looping section (times in seconds).
// Tracks not listed here loop the whole file.
const TRACK_LOOPS = {
    'hopes_and_dreams.mp3': { start: 181.9, end: 288.539854 },
};

const START_FADE_MS = 600;
const SWITCH_FADE_IN_MS = 500;
const SWITCH_FADE_OUT_MS = 350;
const STOP_FADE_MS = 500;

let audioCtx = null;
let masterGain = null;
let masterVolume = 0.5;

// The battle track that is playing, or null. currentTrackUrl is set as soon as a
// track is requested, so a track that is still loading is not requested twice.
let currentTrack = null;
let currentTrackUrl = null;
let loadToken = 0;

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

function getLoopPoints(raw) {
    const name = typeof raw === 'string' ? raw.trim() : '';
    return Object.hasOwn(TRACK_LOOPS, name) ? TRACK_LOOPS[name] : null;
}

function getEffectiveVolume(settings) {
    if (isMuted || settings.audio.muted) return 0;
    const v = Number(settings.audio.volume);
    return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.5;
}

function setMasterVolume(settings) {
    masterVolume = getEffectiveVolume(settings);
    if (masterGain) masterGain.gain.setTargetAtTime(masterVolume, audioCtx.currentTime, 0.02);
    currentTrack?.applyVolume();
}

function getAudioContext() {
    if (audioCtx) return audioCtx;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return null;
    audioCtx = new AudioContextClass();
    masterGain = audioCtx.createGain();
    masterGain.gain.value = masterVolume;
    masterGain.connect(audioCtx.destination);
    return audioCtx;
}

async function resumeAudioContext() {
    if (audioCtx.state !== 'running') {
        // Without a user gesture resume() can stay pending, so don't wait on it for long.
        await Promise.race([
            audioCtx.resume().catch(() => {}),
            new Promise((resolve) => setTimeout(resolve, 300)),
        ]);
    }
    return audioCtx.state === 'running' ? 'playing' : 'blocked';
}

function rampGain(param, target, durationMs) {
    const now = audioCtx.currentTime;
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    if (durationMs > 0) {
        param.linearRampToValueAtTime(target, now + durationMs / 1000);
    } else {
        param.setValueAtTime(target, now);
    }
}

async function loadAudioBuffer(url) {
    const ctx = getAudioContext();
    if (!ctx) throw new Error('Web Audio is not available.');
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return ctx.decodeAudioData(await response.arrayBuffer());
}

// Web Audio track: loops without a gap and can loop a section after an intro.
function createBufferTrack(url, buffer, loop) {
    const gain = audioCtx.createGain();
    gain.gain.value = 0;
    gain.connect(masterGain);

    const source = audioCtx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    if (loop && loop.start < loop.end && loop.end <= buffer.duration) {
        source.loopStart = loop.start;
        source.loopEnd = loop.end;
    }
    source.connect(gain);

    let started = false;
    let stopped = false;

    return {
        url,
        async start(fadeMs) {
            if (!started) {
                source.start();
                started = true;
            }
            rampGain(gain.gain, 1, fadeMs);
            return resumeAudioContext();
        },
        resume: () => resumeAudioContext(),
        isPlaying: () => started && !stopped && audioCtx.state === 'running',
        applyVolume() {},
        stop(fadeMs) {
            if (stopped) return;
            stopped = true;
            const release = () => {
                source.disconnect();
                gain.disconnect();
            };
            if (!started) {
                release();
                return;
            }
            rampGain(gain.gain, 0, fadeMs);
            source.onended = release;
            source.stop(audioCtx.currentTime + fadeMs / 1000 + 0.05);
        },
    };
}

// <audio> track, for files Web Audio can't read (such as links to other sites without CORS).
function createElementTrack(url) {
    const el = new Audio(url);
    el.loop = true;
    let level = 0;
    let fadeTimer = null;

    const apply = () => {
        el.volume = Math.max(0, Math.min(1, level * masterVolume));
    };

    const fade = (target, durationMs, onComplete) => {
        clearInterval(fadeTimer);
        fadeTimer = null;
        const startLevel = level;
        const steps = 15;
        let step = 0;
        if (durationMs <= 0) {
            level = target;
            apply();
            onComplete?.();
            return;
        }
        fadeTimer = setInterval(() => {
            step++;
            const progress = Math.min(1, step / steps);
            level = startLevel + (target - startLevel) * progress;
            apply();
            if (progress >= 1) {
                clearInterval(fadeTimer);
                fadeTimer = null;
                onComplete?.();
            }
        }, Math.max(16, Math.floor(durationMs / steps)));
    };

    const play = async (fadeMs) => {
        if (fadeMs) {
            level = 0;
            apply();
        }
        try {
            // Some browsers start playback without returning a promise.
            await el.play();
        } catch (error) {
            if (error?.name === 'NotAllowedError') return 'blocked';
            if (error?.name === 'AbortError') return 'aborted';
            console.warn('[VOHAD Companion] Could not play the battle track.', error);
            return 'error';
        }
        if (el.paused) return 'blocked';
        fade(1, fadeMs);
        return 'playing';
    };

    return {
        url,
        start: play,
        resume: () => play(0),
        isPlaying: () => !el.paused,
        applyVolume: apply,
        stop(fadeMs) {
            fade(0, el.paused ? 0 : fadeMs, () => {
                el.pause();
                el.removeAttribute('src');
                el.load();
            });
        },
    };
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

function showPlayResult(result) {
    const playBtn = pillEl?.querySelector('.vohad-pill-play');
    if (!playBtn || result === 'aborted') return;
    const alreadyShown = !playBtn.hidden;
    playBtn.hidden = result === 'playing';
    if (result === 'error' && !alreadyShown && typeof toastr !== 'undefined') {
        toastr.warning('Could not play the battle track. Check the uploaded file or audio URL.', 'VOHAD Companion');
    }
}

function ensureAudioPill(settings, onSettingsChange) {
    if (pillEl) return pillEl;

    pillEl = document.createElement('div');
    pillEl.id = 'vohad-audio-pill';
    pillEl.className = 'vohad-audio-pill hidden';
    pillEl.innerHTML = `
        <button type="button" class="vohad-pill-play" hidden>Play Battle Music</button>
        <button type="button" class="vohad-pill-mute" title="Mute or unmute battle music">🔊</button>
        <input type="range" class="vohad-pill-vol" min="0" max="1" step="0.05" value="${settings.audio.volume}">
    `;

    const muteBtn = pillEl.querySelector('.vohad-pill-mute');
    const volSlider = pillEl.querySelector('.vohad-pill-vol');
    const playBtn = pillEl.querySelector('.vohad-pill-play');

    playBtn.addEventListener('click', async () => {
        const track = currentTrack;
        if (!track) return;
        const result = await track.resume();
        if (track === currentTrack) showPlayResult(result);
    });

    muteBtn.addEventListener('click', () => {
        isMuted = !isMuted;
        settings.audio.muted = isMuted;
        muteBtn.textContent = isMuted ? '🔇' : '🔊';
        setMasterVolume(settings);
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
        setMasterVolume(settings);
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

async function playTrack(url, loop) {
    const token = ++loadToken;
    const previous = currentTrack;
    currentTrack = null;
    currentTrackUrl = url;
    previous?.stop(SWITCH_FADE_OUT_MS);

    let track;
    try {
        track = createBufferTrack(url, await loadAudioBuffer(url), loop);
    } catch {
        track = createElementTrack(url);
    }

    if (token !== loadToken) {
        track.stop(0);
        return;
    }
    currentTrack = track;
    const result = await track.start(previous ? SWITCH_FADE_IN_MS : START_FADE_MS);
    if (token === loadToken) showPlayResult(result);
}

export function updateAudioForState(state, prevState, settings, onSettingsChange) {
    if (!settings.enabled || !settings.audio.enabled) {
        stopAllAudio();
        return;
    }

    isMuted = Boolean(settings.audio.muted);
    setMasterVolume(settings);

    if (state.inCombat) {
        // Play encounter SFX when transitioning from out-of-combat -> in-combat
        if (!prevState.inCombat && settings.audio.cues.encounter) {
            playOneShot(settings.audio.cues.encounter, settings);
        }

        const classTracks = settings.audio.tracks || {};
        const desiredRaw = classTracks[state.battleClass] || classTracks['NORMAL BATTLE'] || '';
        const desiredUrl = resolveUrl(desiredRaw);

        if (desiredUrl && desiredUrl !== currentTrackUrl) {
            syncPillVisibility(true, settings, onSettingsChange);
            pillEl.querySelector('.vohad-pill-play').hidden = true;
            playTrack(desiredUrl, getLoopPoints(desiredRaw));
        } else if (desiredUrl && currentTrack && !currentTrack.isPlaying()) {
            syncPillVisibility(true, settings, onSettingsChange);
            const track = currentTrack;
            track.resume().then((result) => {
                if (track === currentTrack) showPlayResult(result);
            });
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
    setMasterVolume(settings);
    if (pillEl) {
        const muteBtn = pillEl.querySelector('.vohad-pill-mute');
        const volSlider = pillEl.querySelector('.vohad-pill-vol');
        if (muteBtn) muteBtn.textContent = isMuted ? '🔇' : '🔊';
        if (volSlider) volSlider.value = String(settings.audio.volume);
    }
}

export function stopBgm(fadeOut = true) {
    loadToken++;
    currentTrackUrl = null;
    currentTrack?.stop(fadeOut ? STOP_FADE_MS : 0);
    currentTrack = null;
}

export function stopAllAudio() {
    stopBgm(false);
    for (const cue of activeCues) cue.pause();
    activeCues.clear();
    if (pillEl) {
        pillEl.classList.add('hidden');
    }
}
