// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Sweekrit Bhatnagar

// The ROG tab's parsing of asusctl: `node --experimental-default-type=module --test tests/extension/*.test.js`.

import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
    activeProfile, armouryValue, profileDefaults, chargeLimit, gpuMode, keyboardBrightness,
} from '../../gnome-extension/src/custom/rogRules.js';

test('profile, charge limit and keyboard brightness come from asusctl output', () => {
    assert.equal(activeProfile('Active profile: Quiet\n\nAC profile Performance\nBattery profile Quiet\n'), 'Quiet');
    assert.equal(activeProfile(''), null);
    assert.equal(chargeLimit('Current battery charge limit: 80%\n'), 80);
    assert.equal(chargeLimit(null), null);
    assert.equal(keyboardBrightness('Current keyboard led brightness: High\n'), 'high');
    assert.equal(keyboardBrightness('Current keyboard led brightness: Med\n'), 'med');
    assert.equal(keyboardBrightness('nonsense'), null);
});

test('armoury values pick the bracketed choice of the named attribute', () => {
    const list = 'boot_sound:\n  current: [0,(1)]\n\ndgpu_disable:\n  current: [(0),1]\n\n' +
        'gpu_mux_mode:\n  current: [0,(1)]\n\nnv_temp_target:\n  current: 75..[87]..87\n  default: 87\n\nnv_base_tgp:\n  current: 55\n';
    assert.equal(armouryValue(list, 'gpu_mux_mode'), 1);
    assert.equal(armouryValue(list, 'dgpu_disable'), 0);
    assert.equal(armouryValue(list, 'nv_temp_target'), 87);
    assert.equal(armouryValue(list, 'nv_base_tgp'), 55);
    assert.equal(armouryValue(list, 'missing'), null);
    assert.equal(armouryValue(null, 'gpu_mux_mode'), null);
});

test('GPU mode names', () => {
    assert.equal(gpuMode(0, 0), 'Ultimate (dGPU only)');
    assert.equal(gpuMode(1, 0), 'Hybrid');
    assert.equal(gpuMode(1, 1), 'Eco (iGPU only)');
    assert.equal(gpuMode(null, null), null);
});

test('the AC and battery profiles come from asusctl profile get', () => {
    assert.deepEqual(profileDefaults('Active profile: Quiet\n\nAC profile Performance\nBattery profile Quiet\n'),
        {ac: 'Performance', battery: 'Quiet'});
    assert.deepEqual(profileDefaults(null), {ac: null, battery: null});
});
