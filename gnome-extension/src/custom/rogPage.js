// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Sweekrit Bhatnagar

// The ROG tab: performance profile, keyboard brightness and battery charge limit through asusctl (asusd makes the
// privileged change), and the GPU mode, shown only: changing it needs a reboot and is left to ROG Control Center.

import GObject from 'gi://GObject';

import {run} from './io.js';
import {PolledPage, row, segmented, value} from './polledPage.js';
import {
    BRIGHTNESS, CHARGE_LIMITS, PROFILES, activeProfile, armouryValue, chargeLimit, gpuMode, keyboardBrightness,
} from './rogRules.js';

export const RogPage = GObject.registerClass(
class RogPage extends PolledPage {
    _init(daemon, size) {
        super._init(daemon, size, {name: 'rog', title: 'ROG', appId: 'org.opengamingcollective.rog-control-center.desktop',
            pollMs: 3000});
        this._gpuText = null;

        this._profile = segmented(PROFILES.map(name => [name, name]),
            name => this._set(this._profile, name, ['asusctl', 'profile', 'set', name]));
        row(this.body, 'Profile', this._profile);
        this._keyboard = segmented(BRIGHTNESS.map(level => [level, level === 'med' ? 'Med' : level[0].toUpperCase() + level.slice(1)]),
            level => this._set(this._keyboard, level, ['asusctl', 'leds', 'set', level]));
        row(this.body, 'Keyboard', this._keyboard);
        this._limit = segmented(CHARGE_LIMITS.map(limit => [limit, `${limit}%`]),
            limit => this._set(this._limit, limit, ['asusctl', 'battery', 'limit', String(limit)]));
        this._limitOther = value('');
        row(this.body, 'Charge limit', this._limit, this._limitOther);
        this._gpu = value();
        row(this.body, 'GPU mode', this._gpu);
    }

    onActivate() {
        // The GPU mode changes only with a reboot: read once per showing.
        this._gpuText = null;
        super.onActivate();
    }

    async refresh(cancellable) {
        const [profile, leds, battery, armoury] = await Promise.all([
            run(['asusctl', 'profile', 'get'], cancellable),
            run(['asusctl', 'leds', 'get'], cancellable),
            run(['asusctl', 'battery', 'info'], cancellable),
            this._gpuText === null ? run(['asusctl', 'armoury', 'list'], cancellable) : null,
        ]);
        if (!this.alive(cancellable))
            return;
        if (profile === null && leds === null && battery === null) {
            this.status = 'asusctl or asusd not available';
            for (const control of [this._profile, this._keyboard, this._limit])
                control.enabled = false;
            return;
        }
        this.status = '';
        this._show(this._profile, activeProfile(profile));
        this._show(this._keyboard, keyboardBrightness(leds));
        const limit = chargeLimit(battery);
        this._show(this._limit, limit);
        // A limit set elsewhere that has no button here is still shown.
        this._limitOther.text = limit !== null && !CHARGE_LIMITS.includes(limit) ? `${limit}%` : '';
        if (armoury !== null)
            this._gpuText = gpuMode(armouryValue(armoury, 'gpu_mux_mode'), armouryValue(armoury, 'dgpu_disable')) ?? '—';
        this._gpu.text = this._gpuText ?? '—';
    }

    _show(control, current) {
        control.enabled = current !== null;
        control.select(current);
    }

    /** Lights the choice at once, runs the change, then reads back what asusd really has. */
    _set(control, key, argv) {
        control.select(key);
        this.act(cancellable => run(argv, cancellable));
    }
});
