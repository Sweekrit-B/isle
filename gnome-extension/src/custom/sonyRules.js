// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Sweekrit Bhatnagar

// sonyd's structured IPC (docs/ipc-and-lifecycle.md in sony-device-center), read for the Sony tab. Needs nothing of
// GNOME (tests/extension/sonyRules.test.js).

/** Equalizer presets by sonyd's numeric code, in the order the tab steps through them. Manual (0xa0) is set by
 * custom bands, so it is shown but never picked here. */
export const EQ_PRESETS = [
    [0x00, 'Off'], [0x10, 'Bright'], [0x11, 'Excited'], [0x12, 'Mellow'], [0x13, 'Relaxed'], [0x14, 'Vocal'],
    [0x15, 'Treble Boost'], [0x16, 'Bass Boost'], [0x17, 'Speech'],
];

/** Ambient level used when none was seen yet: the middle of 1..20. */
export const DEFAULT_AMBIENT = 10;

let nextId = 1;

/** A version 1 request line's object. */
export function request(method, params) {
    return params === undefined ? {version: 1, id: nextId++, method} : {version: 1, id: nextId++, method, params};
}

/** The data of an ok reply, or {error} with sonyd's message. */
export function replyData(reply) {
    if (!reply)
        return {error: 'sonyd is not running'};
    if (!reply.ok)
        return {error: reply.error?.message || reply.error?.code || 'Request failed'};
    return {data: reply.data};
}

/** The heading's status for a snapshot. */
export function connectionText(state) {
    if (state.connected)
        return state.name || 'Connected';
    const how = {retrying: 'reconnecting', connecting: 'connecting', disconnected: 'disconnected'}[state.connectionState];
    return `${state.name || 'Headset'} ${how ?? state.connectionState ?? 'not connected'}`;
}

/** "Battery 80%", "L 70% · R 75% · Case 40%", with "charging" when it is; a dash when unknown. */
export function batteryText(battery) {
    if (!battery)
        return '—';
    const parts = [];
    if (battery.main !== null && battery.main !== undefined)
        parts.push(`${battery.main}%`);
    for (const [key, name] of [['left', 'L'], ['right', 'R'], ['case', 'Case']]) {
        if (battery[key] !== null && battery[key] !== undefined)
            parts.push(`${name} ${battery[key]}%`);
    }
    if (!parts.length)
        return '—';
    return `${parts.join(' · ')}${battery.charging ? ' · charging' : ''}`;
}

/** The preset after (step 1) or before (step -1) `code`, wrapping; from an unknown code (Manual), Off. */
export function stepPreset(code, step) {
    const at = EQ_PRESETS.findIndex(([each]) => each === code);
    if (at < 0)
        return EQ_PRESETS[0][0];
    return EQ_PRESETS[(at + step + EQ_PRESETS.length) % EQ_PRESETS.length][0];
}

/** A preset's name, as the snapshot gives it when it has one. */
export function presetName(equalizer) {
    return equalizer?.presetName || EQ_PRESETS.find(([code]) => code === equalizer?.preset)?.[1] || '—';
}

/** The file name of the headset's artwork in Sony Device Center's resources/devices, as the app picks it from the
 * name, or null for a model it has no artwork for. */
export function artworkName(name) {
    const lower = (name ?? '').toLowerCase();
    const generation = ['xm6', 'xm5', 'xm4'].find(each => lower.includes(each));
    if (!generation)
        return null;
    return `${lower.includes('wf') ? 'wf' : 'wh'}-1000${generation}.png`;
}

/** How full the battery ring is (0..1): the headset's level, or the emptier earbud's; null when unknown. */
export function batteryLevel(battery) {
    const levels = [battery?.main ?? battery?.left, battery?.right].filter(level => typeof level === 'number');
    return levels.length ? Math.min(...levels) / 100 : null;
}

/** The line under the headset's name: "Connected · 80%", or the connection state ("Reconnecting"). */
export function statusText(state) {
    if (state.connected) {
        const battery = batteryText(state.battery);
        return battery === '—' ? 'Connected' : `Connected · ${battery}`;
    }
    const how = {retrying: 'Reconnecting', connecting: 'Connecting', disconnected: 'Disconnected'}[state.connectionState];
    return how ?? 'Not connected';
}
