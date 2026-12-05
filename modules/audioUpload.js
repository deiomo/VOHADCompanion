import { eventSource, event_types, saveSettings, saveSettingsDebounced } from '../../../../../script.js';
import { uploadFileAttachment } from '../../../../chats.js';
import { cancelDebounce, getBase64Async, uuidv4 } from '../../../../utils.js';

const AUDIO_EXTENSIONS = ['.mp3', '.wav', '.ogg', '.opus', '.m4a', '.aac', '.flac'];
const MAX_AUDIO_BYTES = 50_000_000;
let pendingSettingsSave = Promise.resolve();

async function uploadAudio(file) {
    const extension = file.name.match(/\.[^.]+$/)?.[0].toLowerCase();
    if (!AUDIO_EXTENSIONS.includes(extension)) {
        throw new Error('Choose an MP3, WAV, OGG, Opus, M4A, AAC, or FLAC file.');
    }
    if (file.size === 0 || file.size > MAX_AUDIO_BYTES) {
        throw new Error('Choose a non-empty audio file up to 50 MB.');
    }

    const stem = file.name.slice(0, -extension.length).replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 80);
    const filename = `vohad-${stem || 'audio'}-${uuidv4()}${extension}`;
    const dataUrl = await getBase64Async(file);
    const path = await uploadFileAttachment(filename, dataUrl.slice(dataUrl.indexOf(',') + 1));
    if (!path) throw new Error('Upload failed. Check the connection and try again.');
    return path;
}

function saveAudioAssignment() {
    // SillyTavern saves all extension settings together, so serialize upload saves.
    const save = pendingSettingsSave.then(async () => {
        let confirmed = false;
        const confirmSave = () => { confirmed = true; };
        eventSource.on(event_types.SETTINGS_UPDATED, confirmSave);
        try {
            cancelDebounce(saveSettingsDebounced);
            await saveSettings();
        } finally {
            eventSource.removeListener(event_types.SETTINGS_UPDATED, confirmSave);
        }
        if (!confirmed) {
            throw new Error('SillyTavern has not confirmed the track assignment was saved. Try again before refreshing.');
        }
    });
    pendingSettingsSave = save.catch(() => {});
    return save;
}

export function bindAudioUpload(input, onUpload) {
    const controls = document.createElement('div');
    controls.className = 'vohad-audio-source';
    input.before(controls);
    controls.appendChild(input);

    const picker = document.createElement('input');
    picker.type = 'file';
    picker.accept = AUDIO_EXTENSIONS.join(',');
    picker.hidden = true;

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'menu_button';
    button.textContent = 'Upload';
    button.setAttribute('aria-label', `Upload audio for ${input.labels[0].textContent}`);
    button.addEventListener('click', () => picker.click());

    const status = document.createElement('div');
    status.className = 'vohad-upload-status';
    status.setAttribute('role', 'status');
    controls.append(button, picker);
    controls.after(status);

    picker.addEventListener('change', async () => {
        const file = picker.files[0];
        picker.value = '';
        if (!file || button.disabled) return;

        button.disabled = true;
        input.readOnly = true;
        status.textContent = `Uploading ${file.name}…`;
        try {
            input.value = await uploadAudio(file);
            input.dispatchEvent(new Event('input'));
            status.textContent = `Saving ${file.name}…`;
            await saveAudioAssignment();
            status.textContent = `Uploaded ${file.name}.`;
            onUpload?.();
        } catch (error) {
            status.textContent = error instanceof Error ? error.message : 'Could not read the audio file.';
        } finally {
            button.disabled = false;
            input.readOnly = false;
        }
    });
}
