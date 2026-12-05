// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Sweekrit Bhatnagar

// The System tab's parsing: `node --experimental-default-type=module --test tests/extension/*.test.js`.

import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
    activeModeUid, batteryText, batteryWatts, cpuShare, fansText, memory, parseCpuStat, parseMeminfo, parseNvidiaSmi, percent,
    sysNumber,
} from '../../gnome-extension/src/custom/systemRules.js';

test('CPU share is busy time over total time between samples', () => {
    const before = parseCpuStat('cpu  100 0 100 700 100 0 0 0 0 0\ncpu0 1 2 3 4\n');
    const after = parseCpuStat('cpu  200 0 200 1300 100 0 0 0 0 0\n');
    assert.deepEqual(before, {idle: 800, total: 1000});
    assert.equal(cpuShare(before, after), 0.25);
    assert.equal(cpuShare(before, before), null);
    assert.equal(parseCpuStat(''), null);
    assert.equal(parseCpuStat(null), null);
});

test('memory used is total less available', () => {
    const mem = parseMeminfo('MemTotal:       32000000 kB\nMemFree:  1 kB\nMemAvailable:   24000000 kB\n');
    assert.deepEqual(mem, {total: 32000000 * 1024, used: 8000000 * 1024});
    assert.equal(memory(mem), '7.6 / 31 GB');
    assert.equal(parseMeminfo('MemTotal: 5 kB\n'), null);
});

test('battery watts come from power_now, or current times voltage', () => {
    assert.deepEqual(batteryWatts('POWER_SUPPLY_STATUS=Discharging\nPOWER_SUPPLY_POWER_NOW=12300000\n'),
        {status: 'Discharging', watts: -12.3});
    const charging = batteryWatts('POWER_SUPPLY_STATUS=Charging\nPOWER_SUPPLY_CURRENT_NOW=2000000\nPOWER_SUPPLY_VOLTAGE_NOW=16000000');
    assert.equal(charging.watts, 32);
    assert.equal(batteryText(charging), '+32.0 W charging');
    assert.equal(batteryText(batteryWatts('POWER_SUPPLY_STATUS=Full\nPOWER_SUPPLY_CURRENT_NOW=0\nPOWER_SUPPLY_VOLTAGE_NOW=16909000')), 'On AC');
    assert.equal(batteryText(batteryWatts('POWER_SUPPLY_STATUS=Discharging\nPOWER_SUPPLY_POWER_NOW=8000000')), '−8.0 W');
    assert.equal(batteryWatts(''), null);
    assert.equal(batteryText(null), '—');
});

test('nvidia-smi line gives share, temperature and watts', () => {
    assert.deepEqual(parseNvidiaSmi('9, 42, 5.99\n'), {share: 0.09, temp: 42, watts: 5.99});
    assert.deepEqual(parseNvidiaSmi('9, 42, [N/A]\n'), {share: 0.09, temp: 42, watts: null});
    assert.equal(parseNvidiaSmi('NVIDIA-SMI has failed'), null);
    assert.equal(parseNvidiaSmi(null), null);
});

test('formatting shows a dash when a value is unknown', () => {
    assert.equal(sysNumber('54250\n', 1000), 54.25);
    assert.equal(sysNumber(null), null);
    assert.equal(sysNumber(''), null);
    assert.equal(percent(null), '—');
    assert.equal(percent(0.236), '24%');
    assert.equal(fansText([{label: 'cpu_fan', rpm: 2400}, {label: 'mid_fan', rpm: 0}, {label: 'gpu_fan', rpm: null}]),
        'CPU 2400 · Mid 0 rpm');
    assert.equal(fansText([]), '—');
});

test('the active CoolerControl mode is read from its known field names', () => {
    assert.equal(activeModeUid({current_mode_uid: 'a1', previous_mode_uid: 'b2'}), 'a1');
    assert.equal(activeModeUid({currentModeUid: 'c3'}), 'c3');
    assert.equal(activeModeUid({current_mode_uid: null}), null);
    assert.equal(activeModeUid(null), null);
});
