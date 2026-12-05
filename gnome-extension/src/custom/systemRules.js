// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Sweekrit Bhatnagar

// The System tab's readings from /proc, /sys and nvidia-smi, parsed and formatted. Needs nothing of GNOME, so
// tests/extension/systemRules.test.js runs it under node.

/** CPU time counters from the first line of /proc/stat, or null. */
export function parseCpuStat(text) {
    const line = text?.split('\n').find(each => each.startsWith('cpu '));
    if (!line)
        return null;
    const fields = line.trim().split(/\s+/).slice(1).map(Number);
    if (fields.length < 4 || fields.some(Number.isNaN))
        return null;
    // idle + iowait count as idle; guest time is already inside user and nice.
    const idle = fields[3] + (fields[4] ?? 0);
    const total = fields.slice(0, 8).reduce((sum, each) => sum + each, 0);
    return {idle, total};
}

/** Busy share (0..1) between two `parseCpuStat` samples, or null. */
export function cpuShare(before, after) {
    if (!before || !after)
        return null;
    const total = after.total - before.total;
    if (total <= 0)
        return null;
    return clamp01(1 - (after.idle - before.idle) / total);
}

/** Total and used memory in bytes from /proc/meminfo, or null. */
export function parseMeminfo(text) {
    const kib = name => {
        const match = text?.match(new RegExp(`^${name}:\\s+(\\d+) kB`, 'm'));
        return match ? Number(match[1]) * 1024 : null;
    };
    const total = kib('MemTotal');
    const available = kib('MemAvailable');
    if (!total || available === null)
        return null;
    return {total, used: total - available};
}

/**
 * Battery power in watts from a power_supply uevent: negative while discharging, positive while charging, null when
 * not known. Some batteries give power_now (µW), others only current_now (µA) and voltage_now (µV).
 */
export function batteryWatts(uevent) {
    const values = Object.fromEntries((uevent ?? '').split('\n')
        .map(line => line.split('='))
        .filter(parts => parts.length === 2)
        .map(([key, value]) => [key.replace('POWER_SUPPLY_', ''), value]));
    const status = values.STATUS;
    if (!status)
        return null;
    let watts;
    if (values.POWER_NOW !== undefined)
        watts = Math.abs(Number(values.POWER_NOW)) / 1e6;
    else if (values.CURRENT_NOW !== undefined && values.VOLTAGE_NOW !== undefined)
        watts = Math.abs(Number(values.CURRENT_NOW)) * Number(values.VOLTAGE_NOW) / 1e12;
    if (watts === undefined || Number.isNaN(watts))
        return {status, watts: null};
    return {status, watts: status === 'Discharging' ? -watts : watts};
}

/** nvidia-smi's `--query-gpu=utilization.gpu,temperature.gpu,power.draw --format=csv,noheader,nounits` line. */
export function parseNvidiaSmi(text) {
    const parts = text?.trim().split('\n')[0]?.split(',').map(part => Number(part.trim()));
    if (!parts || parts.length < 3)
        return null;
    const [util, temp, watts] = parts.map(value => (Number.isNaN(value) ? null : value));
    if (util === null && temp === null)
        return null;
    return {share: util === null ? null : clamp01(util / 100), temp, watts};
}

/** A sysfs number (millidegrees, rpm) as a number, or null. */
export function sysNumber(text, scale = 1) {
    const value = Number(text?.trim());
    return text === null || text === undefined || text.trim() === '' || Number.isNaN(value) ? null : value / scale;
}

/** "42%", or a dash. */
export function percent(share) {
    return share === null || share === undefined ? '—' : `${Math.round(share * 100)}%`;
}

/** "54°", or nothing. */
export function degrees(temp) {
    return temp === null || temp === undefined ? '' : `${Math.round(temp)}°`;
}

/** "8.1 / 31 GB". */
export function memory({used, total}) {
    const gb = bytes => bytes / 1024 ** 3;
    const usedText = gb(used) < 10 ? gb(used).toFixed(1) : Math.round(gb(used));
    return `${usedText} / ${Math.round(gb(total))} GB`;
}

/** The battery line: "−12.3 W", "+40 W charging", "On AC", or a dash. */
export function batteryText(battery) {
    if (!battery)
        return '—';
    const {status, watts} = battery;
    if (status === 'Discharging' && watts !== null)
        return `−${Math.abs(watts).toFixed(1)} W`;
    if (status === 'Charging' && watts !== null)
        return `+${watts.toFixed(1)} W charging`;
    return status === 'Full' || status === 'Not charging' ? 'On AC' : status;
}

/** "CPU 2400 · GPU 2300 · Mid 0 rpm" from [{label, rpm}], or a dash. */
export function fansText(fans) {
    const known = fans.filter(fan => fan.rpm !== null);
    if (!known.length)
        return '—';
    const name = label => {
        const short = label.replace(/_fan$/, '');
        return ['cpu', 'gpu'].includes(short) ? short.toUpperCase() : short[0].toUpperCase() + short.slice(1);
    };
    return `${known.map(fan => `${name(fan.label)} ${Math.round(fan.rpm)}`).join(' · ')} rpm`;
}

/** The active mode's uid from CoolerControl's GET /modes-active, whichever name this version gives it, or null. */
export function activeModeUid(reply) {
    const uid = reply?.current_mode_uid ?? reply?.currentModeUid ?? reply?.mode_uid ?? reply?.uid ?? null;
    return typeof uid === 'string' && uid ? uid : null;
}

function clamp01(value) {
    return Math.min(1, Math.max(0, value));
}
