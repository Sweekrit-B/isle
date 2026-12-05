// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Sweekrit Bhatnagar

// LED Controller's color model, copied from its index.html so the tab sends the colors the app would. A color is a
// hue (0..360) plus a white share (0..100). Needs nothing of GNOME (tests/extension/ledRules.test.js).

/** LED Controller's presets: name, hue, white share. */
export const PRESETS = [['Red', 0, 0], ['Orange', 25, 0], ['Yellow', 55, 0], ['Green', 120, 0], ['Teal', 180, 0],
    ['Blue', 240, 0], ['Purple', 285, 0], ['Pink', 330, 40]];
/** Its whites: name, hue, white share. */
export const WHITES = [['Warm', 30, 55], ['Neutral', 0, 100], ['Cool', 210, 80]];
/** The strip's built-in effects shown here (Strobe stays in the app); Steady is a plain color. */
export const EFFECTS = [['STEADY', 'Steady'], ['FADE_COLORS_SLOW', 'Fade'], ['SWITCH_ALL_PRESET_COLORS', 'Jump'],
    ['FLASH_ALL_PRESET_COLORS', 'Flash'], ['BLINK_WHITE', 'Blink']];

/** The app's rgb(hue, white). */
export function rgb(hue, white) {
    return [5, 3, 1].map(n => {
        const k = (n + hue / 60) % 6;
        return Math.round(255 * (1 - (1 - white / 100) * Math.max(0, Math.min(k, 4 - k, 1))));
    });
}

/** The color for a warmth from -100 (cool) to 100 (warm), as the app's Warmth slider sets it. */
export function warmthColor(warmth) {
    return warmth < 0 ? {hue: 210, white: 100 + warmth * 0.3} : {hue: 30, white: 100 - warmth * 0.7};
}

/** The warmth of a white (-100..100), or null for a color the Warmth slider cannot make. */
export function warmthOf({hue, white}) {
    const warmth = hue === 30 ? (100 - white) / 0.7 : hue === 210 ? (white - 100) / 0.3 : white === 100 ? 0 : null;
    return warmth !== null && Math.abs(warmth) <= 100.01 ? Math.round(warmth) : null;
}

/** 'Warm', 'Neutral' or 'Cool' for a warmth, as the app labels it. */
export function warmthName(warmth) {
    return warmth > 5 ? 'Warm' : warmth < -5 ? 'Cool' : 'Neutral';
}
