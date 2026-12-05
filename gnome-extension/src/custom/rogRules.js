// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Sweekrit Bhatnagar

// asusctl's output, parsed for the ROG tab. Needs nothing of GNOME (tests/extension/rogRules.test.js).

export const PROFILES = ['Quiet', 'Balanced', 'Performance'];
export const BRIGHTNESS = ['off', 'low', 'med', 'high'];
export const CHARGE_LIMITS = [60, 80, 100];

/** "Active profile: Quiet" (asusctl profile get), or null. */
export function activeProfile(text) {
    return text?.match(/^Active profile:\s*(\S+)/m)?.[1] ?? null;
}

/** The profiles asusd switches to on AC and on battery ("AC profile Performance"), each null when not given. */
export function profileDefaults(text) {
    return {
        ac: text?.match(/^AC profile\s+(\S+)/m)?.[1] ?? null,
        battery: text?.match(/^Battery profile\s+(\S+)/m)?.[1] ?? null,
    };
}

/** 80 from "Current battery charge limit: 80%" (asusctl battery info), or null. */
export function chargeLimit(text) {
    const match = text?.match(/charge limit:\s*(\d+)%/);
    return match ? Number(match[1]) : null;
}

/** 'high' from "Current keyboard led brightness: High" (asusctl leds get), or null. */
export function keyboardBrightness(text) {
    const word = text?.match(/brightness:\s*(\w+)/)?.[1]?.toLowerCase();
    if (word === 'medium')
        return 'med';
    return BRIGHTNESS.includes(word) ? word : null;
}

/** The selected value of `name` in `asusctl armoury list` ("current: [(0),1]" or "current: 75..[87]..87"), or null. */
export function armouryValue(text, name) {
    const block = text?.split(/\n\s*\n/).find(each => each.trim().startsWith(`${name}:`));
    const current = block?.match(/current:\s*(.+)/)?.[1];
    const picked = current?.match(/\((\d+)\)/) ?? current?.match(/\[(\d+)\]/) ?? current?.match(/^(\d+)$/);
    return picked ? Number(picked[1]) : null;
}

/** How the GPUs are set up, from asus-wmi's gpu_mux_mode (0 dGPU drives the screen, 1 hybrid) and dgpu_disable. */
export function gpuMode(mux, dgpuDisabled) {
    if (mux === 0)
        return 'Ultimate (dGPU only)';
    if (dgpuDisabled === 1)
        return 'Eco (iGPU only)';
    if (mux === 1)
        return 'Hybrid';
    return null;
}
