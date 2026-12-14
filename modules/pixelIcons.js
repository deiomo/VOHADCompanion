// Small pixel icons for the retro menus, drawn on a 9×9 grid ('#' = filled).
// Rendered as crisp SVG in the current text colour, so CSS decides the colour.

const ICONS = {
    FIGHT: [
        '....#....',
        '...###...',
        '...###...',
        '...###...',
        '...###...',
        '.#######.',
        '....#....',
        '...###...',
        '....#....',
    ],
    ACT: [
        '.#######.',
        '#.......#',
        '#.#.#.#.#',
        '#.......#',
        '.###.###.',
        '....#....',
        '...#.....',
        '..#......',
        '.........',
    ],
    ITEM: [
        '...###...',
        '....#....',
        '..#####..',
        '.#.....#.',
        '#.......#',
        '#...#...#',
        '#.......#',
        '.#.....#.',
        '..#####..',
    ],
    MERCY: [
        '#........',
        '#######..',
        '#######..',
        '#######..',
        '#........',
        '#........',
        '#........',
        '#........',
        '##.......',
    ],
    ENV: [
        '...###...',
        '..#####..',
        '.#######.',
        '..#####..',
        '.#######.',
        '#########',
        '....#....',
        '....#....',
        '...###...',
    ],
    SKIP: [
        '#########',
        '.#.....#.',
        '..#...#..',
        '...#.#...',
        '....#....',
        '...#.#...',
        '..#.#.#..',
        '.#.###.#.',
        '#########',
    ],
    DODGE: [
        '#...#....',
        '.#...#...',
        '..#...#..',
        '...#...#.',
        '....#...#',
        '...#...#.',
        '..#...#..',
        '.#...#...',
        '#...#....',
    ],
    BLOCK: [
        '#########',
        '#.......#',
        '#...#...#',
        '#..###..#',
        '#...#...#',
        '.#.....#.',
        '..#...#..',
        '...#.#...',
        '....#....',
    ],
    WAIT: [
        '#........',
        '###......',
        '#####....',
        '#######..',
        '#########',
        '#######..',
        '#####....',
        '###......',
        '#........',
    ],
    HEART: [
        '.##...##.',
        '####.####',
        '#########',
        '#########',
        '.#######.',
        '..#####..',
        '...###...',
        '....#....',
        '.........',
    ],
};

const cache = new Map();

/** The SVG markup for an icon (one <rect> per run of filled pixels). */
export function pixelSvg(name) {
    if (cache.has(name)) return cache.get(name);
    const rows = ICONS[name];
    if (!rows) return '';
    let rects = '';
    rows.forEach((row, y) => {
        for (let x = 0; x < row.length; x++) {
            if (row[x] !== '#') continue;
            let end = x;
            while (row[end + 1] === '#') end++;
            rects += `<rect x="${x}" y="${y}" width="${end - x + 1}" height="1"/>`;
            x = end;
        }
    });
    const svg = `<svg viewBox="0 0 9 9" width="1em" height="1em" fill="currentColor" shape-rendering="crispEdges" aria-hidden="true" focusable="false">${rects}</svg>`;
    cache.set(name, svg);
    return svg;
}

export function hasIcon(name) {
    return Object.hasOwn(ICONS, name);
}

export const ICON_NAMES = Object.keys(ICONS);
