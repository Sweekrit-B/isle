// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Sweekrit Bhatnagar

// The Sony tab: headphone battery, noise cancelling / ambient sound with its level and voice focus, and the
// equalizer preset, through sonyd's Unix socket (structured IPC, version 1). sonyd owns the Bluetooth connection, so
// the tab and Sony Device Center share it; without sonyd the tab says so and changes nothing. Left, the headset's
// artwork from Sony Device Center inside its battery ring; right, the controls.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {Ring, icon, label} from '../widgets.js';
import {findApp, socketJson} from './io.js';
import {PillSlider, PolledPage, box, caption, note, segmented, toggleSwitch} from './polledPage.js';
import {
    DEFAULT_AMBIENT, EQ_PRESETS, artworkName, batteryLevel, replyData, request, statusText,
} from './sonyRules.js';

const APP_ID = 'sony-device-center.desktop';
const SOCKET = GLib.build_filenamev([GLib.get_user_runtime_dir(), 'sony-device-center.sock']);
/** sonyd answers a snapshot from its cache; a write waits for the headset's acknowledgement (up to 30 s queued). */
const SNAPSHOT_TIMEOUT_S = 5;
const AMBIENT_MAX = 20;
const EQ_COLUMNS = 3;
const RING_SIZE = 108;
const ART_SIZE = 72;

export const SonyPage = GObject.registerClass(
class SonyPage extends PolledPage {
    _init(daemon, size) {
        super._init(daemon, size, {name: 'sony', appId: APP_ID, pollMs: 2000, vertical: false,
            spacing: 22});
        this._state = null;
        this._artName = undefined;
        /** The last ambient level above zero: ANC and Off report 0, which would be a wrong level to restore. */
        this._ambientLevel = DEFAULT_AMBIENT;

        const side = box('isle-sony-side', {vertical: true});
        this._art = new St.Icon({gicon: icon('isle-sony'), icon_size: ART_SIZE});
        this._ring = new Ring({size: RING_SIZE, lineWidth: 5, child: this._art});
        this._ring.x_align = Clutter.ActorAlign.CENTER;
        side.add_child(this._ring);
        this._name = label('—', 'isle-custom-value isle-custom-strong isle-sony-name',
            {x_align: Clutter.ActorAlign.CENTER, x_expand: false});
        side.add_child(this._name);
        const status = box('isle-sony-status', {x_align: Clutter.ActorAlign.CENTER});
        this._dot = new St.Widget({style_class: 'isle-sony-dot', y_align: Clutter.ActorAlign.CENTER});
        status.add_child(this._dot);
        this._status = note('sonyd is not running');
        status.add_child(this._status);
        side.add_child(status);
        const open = this.openButton();
        open.x_align = Clutter.ActorAlign.CENTER;
        side.add_child(open);
        this.add_child(side);

        const controls = box('isle-sony-controls', {vertical: true, x_expand: true});
        this._noise = segmented([['cancelling', 'Noise cancelling'], ['ambient', 'Ambient'], ['off', 'Off']],
            mode => this._setNoise(mode));
        this._noise.x_align = Clutter.ActorAlign.START;
        controls.add_child(this._noise);

        this._ambientRow = box('isle-custom-row isle-sony-ambient');
        this._ambientRow.add_child(caption('Level', {y_align: Clutter.ActorAlign.CENTER}));
        this._level = new PillSlider({onRelease: level => this._setAmbient(Math.round(level * (AMBIENT_MAX - 1)) + 1)});
        this._ambientRow.add_child(this._level);
        this._levelText = label('—', 'isle-custom-value isle-sony-level', {y_align: Clutter.ActorAlign.CENTER});
        this._ambientRow.add_child(this._levelText);
        this._ambientRow.add_child(note('Voice focus', {y_align: Clutter.ActorAlign.CENTER}));
        this._voice = toggleSwitch('Voice focus', on => this._setAmbient(this._ambientLevel, on));
        this._ambientRow.add_child(this._voice);
        controls.add_child(this._ambientRow);

        controls.add_child(caption('Equalizer', {style_class: 'isle-custom-caption isle-sony-eq-caption'}));
        this._presets = new Map();
        for (let at = 0; at < EQ_PRESETS.length; at += EQ_COLUMNS) {
            const line = box('isle-sony-eq-row');
            for (const [code, name] of EQ_PRESETS.slice(at, at + EQ_COLUMNS)) {
                const chip = new St.Button({style_class: 'isle-sony-chip', label: name, can_focus: true,
                    x_expand: true});
                chip.connect('clicked', () => this._setPreset(code));
                this._presets.set(code, chip);
                line.add_child(chip);
            }
            controls.add_child(line);
        }
        this._error = note('', {visible: false});
        controls.add_child(this._error);
        this.add_child(controls);
        this._enable(false);
    }

    async refresh(cancellable) {
        const reply = await socketJson(SOCKET, request('snapshot'), cancellable, SNAPSHOT_TIMEOUT_S);
        if (!this.alive(cancellable))
            return;
        const {data, error} = replyData(reply);
        if (error) {
            this._state = null;
            this._status.text = error;
            this._dot.remove_style_class_name('connected');
            this._ring.progress = 0;
            this._enable(false);
            return;
        }
        this._show(data);
    }

    _show(state) {
        this._state = state;
        const connected = Boolean(state.connected);
        this._name.text = state.name || 'Headset';
        this._showArt(state.name);
        if (connected)
            this._dot.add_style_class_name('connected');
        else
            this._dot.remove_style_class_name('connected');
        this._status.text = statusText(state);
        this._ring.progress = connected ? batteryLevel(state.battery) ?? 0 : 0;

        const noise = state.noiseControl ?? {};
        if (noise.ambientLevel > 0)
            this._ambientLevel = noise.ambientLevel;
        this._noise.select(connected ? noise.mode : null);
        this._level.value = (this._ambientLevel - 1) / (AMBIENT_MAX - 1);
        this._levelText.text = String(this._ambientLevel);
        this._voice.on = Boolean(noise.focusOnVoice);
        const eq = state.equalizer?.preset;
        for (const [code, chip] of this._presets)
            chip.checked = connected && code === eq;
        this._enable(connected, state.capabilities ?? {}, noise.mode === 'ambient');
        // An error stays until the next change succeeds, as in the app.
        if (connected && !state.lastError)
            this._showError('');
    }

    /** The headset's artwork from Sony Device Center (beside its executable), or a headphone glyph without one. */
    _showArt(name) {
        const file = artworkName(name);
        if (file === this._artName)
            return;
        this._artName = file;
        const executable = findApp(APP_ID)?.get_app_info()?.get_executable();
        const path = file && executable && GLib.path_is_absolute(executable)
            ? GLib.build_filenamev([GLib.path_get_dirname(executable), 'resources', 'devices', file]) : null;
        const art = path && GLib.file_test(path, GLib.FileTest.EXISTS);
        this._art.gicon = art ? new Gio.FileIcon({file: Gio.File.new_for_path(path)}) : icon('isle-sony');
        this._art.icon_size = art ? ART_SIZE : 40;
    }

    _enable(connected, caps = {}, ambient = false) {
        this._noise.enabled = connected && Boolean(caps.anc || caps.ambient);
        // The level and voice focus stay in place, live only in Ambient.
        const live = connected && ambient && Boolean(caps.ambient);
        this._ambientRow.reactive = live;
        this._level.reactive = live;
        this._voice.reactive = live && Boolean(caps.focusOnVoice);
        this._ambientRow.opacity = live ? 255 : 110;
        const eq = connected && Boolean(caps.equalizer);
        for (const chip of this._presets.values()) {
            chip.reactive = eq;
            chip.opacity = eq ? 255 : 110;
        }
    }

    _showError(text) {
        this._error.text = text;
        this._error.visible = Boolean(text);
    }

    _setNoise(mode) {
        if (!this._state?.connected)
            return;
        this._noise.select(mode);
        if (mode === 'ambient')
            this._setAmbient(this._ambientLevel);
        else
            this._send('anc', {enabled: mode === 'cancelling'});
    }

    _setAmbient(level, focusOnVoice = this._voice.on) {
        if (!this._state?.connected)
            return;
        this._ambientLevel = level;
        this._levelText.text = String(level);
        this._voice.on = focusOnVoice;
        this._send('ambient', {level, focusOnVoice});
    }

    _setPreset(preset) {
        if (!this._state?.connected)
            return;
        for (const [code, chip] of this._presets)
            chip.checked = code === preset;
        this._send('eqPreset', {preset});
    }

    /** A write: the reply is the state after the headset acknowledged it, or an error shown under the presets. */
    _send(method, params) {
        this.act(async cancellable => {
            const {data, error} = replyData(await socketJson(SOCKET, request(method, params), cancellable));
            if (!this.alive(cancellable))
                return;
            this._showError(error ? `Not changed: ${error}` : '');
            if (data)
                this._show(data);
        });
    }
});
