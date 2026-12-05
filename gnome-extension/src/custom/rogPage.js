// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Sweekrit Bhatnagar

// The ROG tab: performance profile, keyboard brightness and battery charge limit through asusctl (asusd makes the
// privileged change), and the GPU mode, shown only: changing it needs a reboot and is left to ROG Control Center.
// Left, the profiles as a list tagged with the ones asusd uses on AC and on battery; right, the rest.

import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {icon, label} from '../widgets.js';
import {run} from './io.js';
import {PolledPage, box, caption, note, segmented} from './polledPage.js';
import {
    BRIGHTNESS, CHARGE_LIMITS, PROFILES, activeProfile, armouryValue, chargeLimit, gpuMode, keyboardBrightness,
    profileDefaults,
} from './rogRules.js';

export const RogPage = GObject.registerClass(
class RogPage extends PolledPage {
    _init(daemon, size) {
        super._init(daemon, size, {name: 'rog', appId: 'org.opengamingcollective.rog-control-center.desktop',
            pollMs: 3000, vertical: false, spacing: 18});
        this._gpuText = null;

        const list = box('isle-rog-list', {vertical: true});
        list.add_child(caption('Performance', {style_class: 'isle-custom-caption isle-rog-list-caption'}));
        this._profiles = new Map(PROFILES.map(name => [name, this._profileRow(name, list)]));
        this.add_child(list);

        const side = box('isle-rog-side', {vertical: true, x_expand: true});
        const top = box('isle-custom-row');
        top.add_child(new St.Widget({x_expand: true}));
        top.add_child(this.openButton());
        side.add_child(top);

        this._keyboard = segmented(BRIGHTNESS.map(level => [level, level === 'med' ? 'Med'
            : level[0].toUpperCase() + level.slice(1)]),
        level => this._set(this._keyboard, level, ['asusctl', 'leds', 'set', level]));
        side.add_child(this._line('Keyboard', this._keyboard));
        this._limit = segmented(CHARGE_LIMITS.map(limit => [limit, `${limit}%`]),
            limit => this._set(this._limit, limit, ['asusctl', 'battery', 'limit', String(limit)]));
        this._limitOther = note('');
        side.add_child(this._line('Charge limit', this._limitOther, this._limit));

        const gpu = box('isle-custom-card isle-rog-gpu');
        gpu.add_child(new St.Icon({gicon: icon('isle-custom-lock'), icon_size: 14, y_align: Clutter.ActorAlign.CENTER}));
        const words = box('', {vertical: true, x_expand: true});
        this._gpu = label('GPU · —', 'isle-custom-value isle-custom-strong');
        words.add_child(this._gpu);
        words.add_child(note('Switch in ROG Control Center. Needs a reboot.'));
        gpu.add_child(words);
        side.add_child(gpu);
        this.add_child(side);

    }

    /** A profile's row: its icon, its name, and AC / BATTERY tags when asusd picks it for that power source. */
    _profileRow(name, list) {
        const button = new St.Button({style_class: 'isle-rog-profile', can_focus: true, x_expand: true,
            accessible_name: name});
        const content = box('isle-rog-profile-box', {x_expand: true});
        const glyph = new St.Icon({icon_size: 16, y_align: Clutter.ActorAlign.CENTER});
        content.add_child(glyph);
        content.add_child(label(name, 'isle-rog-profile-name', {x_expand: true}));
        const ac = label('AC', 'isle-rog-tag', {visible: false});
        const battery = label('BATTERY', 'isle-rog-tag', {visible: false});
        content.add_child(battery);
        content.add_child(ac);
        button.set_child(content);
        button.connect('clicked', () => {
            this._selectProfile(name);
            this.act(cancellable => run(['asusctl', 'profile', 'set', name], cancellable));
        });
        list.add_child(button);
        return {button, glyph, ac, battery, key: name.toLowerCase()};
    }

    _selectProfile(current) {
        for (const [name, entry] of this._profiles) {
            const on = name === current;
            entry.button.checked = on;
            entry.glyph.gicon = icon(`isle-custom-${entry.key}${on ? '-dark' : ''}`);
        }
    }

    _line(name, ...controls) {
        const line = box('isle-custom-row isle-rog-line');
        line.add_child(caption(name, {x_expand: true}));
        for (const control of controls)
            line.add_child(control);
        return line;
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
        const missing = profile === null && leds === null && battery === null;
        this.reactive = !missing;
        this.opacity = missing ? 110 : 255;
        if (missing) {
            this._gpu.text = 'asusd is not responding';
            return;
        }
        this._selectProfile(activeProfile(profile));
        const {ac, battery: onBattery} = profileDefaults(profile);
        for (const [name, entry] of this._profiles) {
            entry.ac.visible = name === ac;
            entry.battery.visible = name === onBattery;
        }
        this._show(this._keyboard, keyboardBrightness(leds));
        const limit = chargeLimit(battery);
        this._show(this._limit, limit);
        // A limit set elsewhere that has no button here is still shown.
        this._limitOther.text = limit !== null && !CHARGE_LIMITS.includes(limit) ? `${limit}%` : '';
        if (armoury !== null)
            this._gpuText = gpuMode(armouryValue(armoury, 'gpu_mux_mode'), armouryValue(armoury, 'dgpu_disable')) ?? '—';
        this._gpu.text = `GPU · ${this._gpuText ?? '—'}`;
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
