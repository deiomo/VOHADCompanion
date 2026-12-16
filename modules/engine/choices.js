// Finds the numbered choices a story reply ends with ("What will you do? 1. Swim... 5. Drink the
// whole pool."), so the HUD can offer them as buttons. Only a list at the very end of the reply
// counts, numbered 1, 2, 3... without gaps, from 2 to 9 choices, on separate lines or one line.

const MAX_CHOICE = 140;
const TAIL = 2000;

function clean(text) {
    return String(text)
        .replace(/\*\*|__|`/g, '')
        .replace(/^[*_\s]+|[*_\s]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

const MAX_FOOTER_LINES = 2;
const MAX_FOOTER_LINE = 80;

/** A line or two after the list that the choices can still end the reply above. */
function isFooter(lines, before) {
    if (lines.length > MAX_FOOTER_LINES || lines.some((line) => line.length > MAX_FOOTER_LINE)) return false;
    // What comes right before "1.": a question, possibly in italics or quotes ("*What will you do?*").
    return /\?[*_"'”’)\]]*$/.test(before.trimEnd());
}

/**
 * @param {string} message the reply's text
 * @returns {string[]} the choices, or [] when the reply doesn't end with a numbered list
 */
export function findChoices(message) {
    if (typeof message !== 'string' || !message) return [];
    // Hidden sheets and engine tags are HTML comments; <details> blocks and other tags are markup.
    let text = message
        .replace(/<!--[\s\S]*?(-->|$)/g, '')
        .replace(/<details[\s\S]*?<\/details>/gi, '')
        .replace(/<[^>]+>/g, '')
        .replace(/\r/g, '')
        .trimEnd();
    if (text.length > TAIL) text = text.slice(-TAIL);

    // Every "N." / "N)" marker that starts a line or follows a space (optionally in bold).
    const markers = [...text.matchAll(/(^|[\s(])(?:\*\*)?([1-9])(?:\*\*)?[.)](?:\*\*)?[ \t]+(?=\S)/gm)].map((match) => ({
        n: Number(match[2]),
        start: match.index + match[1].length,
        body: match.index + match[0].length,
    }));
    // Walk back from the last "1." that begins an unbroken 1, 2, 3... run reaching the end.
    for (let i = markers.length - 1; i >= 0; i--) {
        if (markers[i].n !== 1) continue;
        const run = [markers[i]];
        for (let j = i + 1; j < markers.length && markers[j].n === run.length + 1; j++) run.push(markers[j]);
        if (run.length < 2) continue;
        const items = run.map((marker, k) => text.slice(marker.body, k + 1 < run.length ? run[k + 1].start : text.length));
        // The last choice is its own line. After it, only a short footer may follow (a countdown or
        // a chapter line, such as "180 Days to New Parallax"), and only when the list answers a
        // question ("What will you do?"); anything longer means the list isn't the reply's end.
        const lastLines = items[items.length - 1].split('\n');
        const footer = lastLines.slice(1).map((line) => line.trim()).filter(Boolean);
        if (footer.length && !isFooter(footer, text.slice(0, run[0].start))) continue;
        items[items.length - 1] = lastLines[0];
        // A choice spread over several paragraphs isn't a choice list.
        if (items.some((item) => /\n\s*\n/.test(item.trim()))) continue;
        // Markers in later lines that aren't part of the run (a "7." after "3.") mean it's not one list.
        if (markers.slice(i + run.length).length) continue;
        // A list on one line ("What will you do? 1. Swim 2. Dive") must follow a question or a
        // colon, and each choice must be one sentence; otherwise it's likely narration.
        const inline = run.some((marker) => marker.start > 0 && text[marker.start - 1] !== '\n');
        if (inline) {
            const lineStart = text.lastIndexOf('\n', run[0].start - 1) + 1;
            const lead = text.slice(lineStart, run[0].start);
            if (lead.trim() && !/[?:][*_]*\s*$/.test(lead)) continue;
            if (items.some((item) => /[.!?]["'”’)]?\s+["'“‘(]?[A-Z]/.test(item.trim()))) continue;
        }
        const choices = items.map(clean).filter(Boolean);
        if (choices.length !== run.length) continue;
        if (choices.some((choice) => choice.length > MAX_CHOICE * 2)) continue;
        return choices.map((choice) => (choice.length > MAX_CHOICE ? `${choice.slice(0, MAX_CHOICE - 1)}…` : choice));
    }
    return [];
}
