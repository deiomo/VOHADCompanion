// "Is everything set up right?": gathers the live preset and profiles for checkSetup()
// (modules/setup/check.js) and shows the result in a popup.

import { getContext } from '../../../../extensions.js';
import { getConnectionProfiles } from './profileSwitcher.js';
import { checkSetup } from './setup/check.js';

// Chat Completion presets keep the global prompt order under this dummy character id.
const GLOBAL_ORDER_ID = '100001';

/** Reads the live preset: the prompts in its global order, with their on/off state. */
function currentPresetPrompts(oai) {
    const orders = Array.isArray(oai?.prompt_order) ? oai.prompt_order : [];
    const order = orders.find((entry) => String(entry.character_id) === GLOBAL_ORDER_ID)?.order ?? orders[0]?.order ?? [];
    const byId = new Map((oai?.prompts ?? []).map((prompt) => [prompt.identifier, prompt]));
    return order
        .filter((entry) => byId.has(entry.identifier))
        .map((entry) => ({ ...byId.get(entry.identifier), enabled: Boolean(entry.enabled) }));
}

function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[c]));
}

/** Runs the check on the live setup and shows it in a popup. Returns the plain-text list. */
export async function showSetupCheck(settings) {
    const context = getContext();
    const oai = context.chatCompletionSettings;
    const results = checkSetup({
        settings,
        mainApi: context.mainApi,
        presetName: oai?.preset_settings_openai ?? '',
        prompts: currentPresetPrompts(oai),
        profiles: getConnectionProfiles(),
    });
    const icon = { ok: '✔', warn: '⚠', info: 'ℹ' };
    const problems = results.filter((r) => r.level === 'warn').length;
    const html = `<div class="vohad-check">
        <h3>VOHAD setup check</h3>
        <p class="vohad-check-sum">${problems ? `${problems} thing${problems > 1 ? 's' : ''} to fix` : 'All good.'}</p>
        <ul>${results.map((r) => `<li class="vohad-check-${r.level}"><span aria-hidden="true">${icon[r.level]}</span> ${escapeHtml(r.text)}</li>`).join('')}</ul>
    </div>`;
    await context.callGenericPopup(html, context.POPUP_TYPE?.TEXT ?? 1, '', { allowVerticalScrolling: true });
    return results.map((r) => `${icon[r.level]} ${r.text}`).join('\n');
}

