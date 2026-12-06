// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Sweekrit Bhatnagar

// The Sony tab: headphone battery, noise cancelling / ambient sound with its level and voice focus, and the
// equalizer preset, through sonyd's Unix socket (structured IPC, version 1). sonyd owns the Bluetooth connection, so
// the tab and Sony Device Center share it; without sonyd the tab says so and changes nothing. Left, the headset's
// artwork from Sony Device Center inside its battery ring; right, the noise modes as symbol tiles, the ambient level
// with voice focus, and the equalizer preset as a card with its symbol and the shape of its sound.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {px} from '../compat.js';
import {Ring, icon, iconButton, label} from '../widgets.js';
import {findApp, socketJson} from './io.js';
import {PillSlider, PolledPage, box, caption, note} from './polledPage.js';
import {
    DEFAULT_AMBIENT, artworkName, batteryLevel, curveLevels, presetIcon, presetName, presetPosition, replyData,
    request, statusText, stepPreset,
} from './sonyRules.js';

const APP_ID = 'sony-device-center.desktop';
const SOCKET = GLib.build_filenamev([GLib.get_user_runtime_dir(), 'sony-device-center.sock']);
/** sonyd answers a snapshot from its cache; a write waits for the headset's acknowledgement (up to 30 s queued). */
const SNAPSHOT_TIMEOUT_S = 5;
const AMBIENT_MAX = 20;
/** Noise modes: sonyd's key, the tile's label and its symbol (icons/isle-custom-<symbol>[-dark].svg). */
const MODES = [['cancelling', 'Cancelling', 'anc'], ['ambient', 'Ambient', 'ambient'], ['off', 'Off', 'listen-off']];
const CURVE_HEIGHT = 40;
/** How long stepping through presets must pause before the last one is sent: one write, not one per click. */
const EQ_SETTLE_MS = 350;
/** Manual: the bands are the user's own, so its curve is never remembered. */
const MANUAL = 0xa0;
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
        /** Each preset's bands as the headset last reported them, so stepping draws its curve at once. */
        this._presetBands = new Map();
        /** The preset picked here that the headset has not confirmed yet; it is shown over older states. */
        this._eqWanted = null;
        this._eqSending = false;
        // Not the page's: a picked preset is still sent when the island closes right after the click.
        this._eqCancellable = new Gio.Cancellable();
        this.connect('destroy', () => this._eqCancellable.cancel());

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
        const modes = box('isle-sony-modes');
        this._modes = new Map(MODES.map(([key, text, symbol]) => [key, this._modeTile(modes, key, text, symbol)]));
        controls.add_child(modes);

        this._ambientRow = box('isle-custom-row isle-sony-ambient');
        this._ambientRow.add_child(caption('Level', {y_align: Clutter.ActorAlign.CENTER}));
        this._level = new PillSlider({onRelease: level => this._setAmbient(Math.round(level * (AMBIENT_MAX - 1)) + 1)});
        this._ambientRow.add_child(this._level);
        this._levelText = label('—', 'isle-custom-value isle-sony-level', {y_align: Clutter.ActorAlign.CENTER});
        this._ambientRow.add_child(this._levelText);
        this._voice = new St.Button({style_class: 'isle-sony-voice', can_focus: true, accessible_name: 'Voice focus',
            y_align: Clutter.ActorAlign.CENTER});
        this._voiceIcon = new St.Icon({gicon: icon('isle-custom-voice'), icon_size: 16});
        this._voice.set_child(this._voiceIcon);
        this._voice.connect('clicked', () => this._setAmbient(this._ambientLevel, !this._voice.checked));
        this._ambientRow.add_child(this._voice);
        controls.add_child(this._ambientRow);

        const eq = box('isle-custom-card isle-sony-eq');
        this._eqBack = iconButton('isle-chevron-left-symbolic', 'isle-sony-step', () => this._stepPreset(-1),
            {accessibleName: 'Previous preset', size: 14});
        eq.add_child(this._eqBack);
        const middle = box('isle-sony-eq-middle', {vertical: true, x_expand: true});
        const head = box('isle-custom-row');
        this._eqIcon = new St.Icon({gicon: icon(presetIcon(0)), icon_size: 14, y_align: Clutter.ActorAlign.CENTER});
        head.add_child(this._eqIcon);
        this._eqName = label('—', 'isle-custom-value isle-custom-strong', {y_align: Clutter.ActorAlign.CENTER});
        head.add_child(this._eqName);
        this._eqPosition = note('', {x_expand: true, x_align: Clutter.ActorAlign.END, y_align: Clutter.ActorAlign.CENTER});
        head.add_child(this._eqPosition);
        middle.add_child(head);
        this._curve = new SoundCurve();
        middle.add_child(this._curve);
        eq.add_child(middle);
        this._eqNext = iconButton('isle-chevron-right-symbolic', 'isle-sony-step', () => this._stepPreset(1),
            {accessibleName: 'Next preset', size: 14});
        eq.add_child(this._eqNext);
        controls.add_child(eq);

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

    /** A noise mode's tile: its symbol and label; the chosen one turns white and its symbol grows. */
    _modeTile(parent, key, text, symbol) {
        const button = new St.Button({style_class: 'isle-sony-mode', can_focus: true, x_expand: true,
            accessible_name: text});
        const content = box('isle-sony-mode-box', {x_align: Clutter.ActorAlign.CENTER});
        const glyph = new St.Icon({gicon: icon(`isle-custom-${symbol}`), icon_size: 16,
            y_align: Clutter.ActorAlign.CENTER});
        content.add_child(glyph);
        content.add_child(label(text, 'isle-sony-mode-name', {y_align: Clutter.ActorAlign.CENTER}));
        button.set_child(content);
        button.connect('clicked', () => this._setNoise(key));
        parent.add_child(button);
        return {button, glyph, symbol};
    }

    _selectMode(current) {
        for (const [key, {button, glyph, symbol}] of this._modes) {
            const on = key === current;
            button.checked = on;
            glyph.gicon = icon(`isle-custom-${symbol}${on ? '-dark' : ''}`);
            glyph.icon_size = on ? 20 : 16;
        }
    }

    _setVoice(on) {
        this._voice.checked = on;
        this._voiceIcon.gicon = icon(`isle-custom-voice${on ? '-dark' : ''}`);
    }

    /** The preset card: symbol, name, place in the list, and the curve of the bands when the snapshot has them. */
    _showPreset(code, bands = null, tenBand = false) {
        const equalizer = {preset: code, presetName: this._state?.equalizer?.preset === code
            ? this._state.equalizer.presetName : ''};
        this._eqIcon.gicon = icon(presetIcon(code));
        this._eqIcon.visible = true;
        this._eqName.text = presetName(equalizer);
        this._eqPosition.text = presetPosition(code);
        const known = bands ?? this._presetBands.get(code);
        if (known)
            this._curve.levels = curveLevels(known.bands ?? known, known.tenBand ?? tenBand);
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
        this._selectMode(connected ? noise.mode : null);
        this._level.value = (this._ambientLevel - 1) / (AMBIENT_MAX - 1);
        this._levelText.text = String(this._ambientLevel);
        this._setVoice(Boolean(noise.focusOnVoice));
        const caps = state.capabilities ?? {};
        if (connected && caps.equalizer) {
            const {preset, bands} = state.equalizer ?? {};
            const tenBand = Boolean(caps.tenBandEqualizer);
            if (Array.isArray(bands) && preset !== MANUAL)
                this._presetBands.set(preset, {bands, tenBand});
            // A picked preset stays shown until the headset reports it, so slower replies never step it back.
            if (this._eqWanted !== null && preset === this._eqWanted && !this._eqSending)
                this._eqWanted = null;
            if (this._eqWanted === null)
                this._showPreset(preset, bands ?? [], tenBand);
            else
                this._showPreset(this._eqWanted);
        }
        this._enable(connected, caps, noise.mode === 'ambient');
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
        const noise = connected && Boolean(caps.anc || caps.ambient);
        for (const {button} of this._modes.values()) {
            button.reactive = noise;
            button.opacity = noise ? 255 : 110;
        }
        // The level and voice focus stay in place, live only in Ambient.
        const live = connected && ambient && Boolean(caps.ambient);
        this._level.reactive = live;
        this._voice.reactive = live && Boolean(caps.focusOnVoice);
        this._ambientRow.opacity = live ? 255 : 80;
        const eq = connected && Boolean(caps.equalizer);
        for (const button of [this._eqBack, this._eqNext])
            button.reactive = eq;
        this._eqBack.get_parent().opacity = eq ? 255 : 110;
        if (!eq) {
            this._eqIcon.visible = false;
            this._eqName.text = connected ? 'No equalizer' : '—';
            this._eqPosition.text = '';
            this._curve.levels = [];
        }
    }

    _showError(text) {
        this._error.text = text;
        this._error.visible = Boolean(text);
    }

    _setNoise(mode) {
        if (!this._state?.connected)
            return;
        this._selectMode(mode);
        if (mode === 'ambient')
            this._setAmbient(this._ambientLevel);
        else
            this._send('anc', {enabled: mode === 'cancelling'});
    }

    _setAmbient(level, focusOnVoice = this._voice.checked) {
        if (!this._state?.connected)
            return;
        this._ambientLevel = level;
        this._levelText.text = String(level);
        this._setVoice(focusOnVoice);
        this._send('ambient', {level, focusOnVoice});
    }

    /** Steps to the next or previous preset at once, with its remembered curve; the headset is told once the
     * clicking pauses, so fast stepping sends one write. */
    _stepPreset(step) {
        if (!this._state?.connected)
            return;
        this._eqWanted = stepPreset(this._eqWanted ?? this._state.equalizer?.preset, step);
        this._showPreset(this._eqWanted);
        this.later('eq', EQ_SETTLE_MS, () => this._sendPreset(), {keep: true});
    }

    /** Sends the picked preset, one write at a time; a newer pick made meanwhile is sent after it. */
    async _sendPreset() {
        if (this._eqSending || this._eqWanted === null)
            return;
        this._eqSending = true;
        const preset = this._eqWanted;
        const reply = await socketJson(SOCKET, request('eqPreset', {preset}), this._eqCancellable);
        this._eqSending = false;
        if (this._destroyed)
            return;
        const {data, error} = replyData(reply);
        if (this._eqWanted !== preset) {
            this._sendPreset();
            return;
        }
        // Answered: from now on the headset's own state is shown, whether or not it took the preset.
        this._eqWanted = null;
        if (this.active) {
            this._showError(error ? `Not changed: ${error}` : '');
            if (data)
                this._show(data);
        }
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

/** The shape of the equalizer's sound: its band levels (-1..1) joined left to right over a flat midline. */
const SoundCurve = GObject.registerClass(
class SoundCurve extends St.DrawingArea {
    _init() {
        super._init({style_class: 'isle-sony-curve', x_expand: true});
        this._levels = [];
        this.set_height(px(CURVE_HEIGHT));
    }

    set levels(levels) {
        if (levels.join() === this._levels.join())
            return;
        this._levels = levels;
        this.queue_repaint();
    }

    vfunc_repaint() {
        const cr = this.get_context();
        const [width, height] = this.get_surface_size();
        const middle = height / 2;
        cr.setLineWidth(px(1));
        cr.setSourceRGBA(1, 1, 1, 0.15);
        cr.moveTo(0, middle);
        cr.lineTo(width, middle);
        cr.stroke();
        const levels = this._levels;
        if (levels.length > 1) {
            const inset = px(2);
            const step = (width - 2 * inset) / (levels.length - 1);
            const points = levels.map((level, i) => [inset + i * step, middle - level * (middle - inset)]);
            cr.moveTo(points[0][0], height);
            points.forEach(([x, y]) => cr.lineTo(x, y));
            cr.lineTo(points.at(-1)[0], height);
            cr.closePath();
            cr.setSourceRGBA(1, 1, 1, 0.1);
            cr.fill();
            cr.moveTo(...points[0]);
            points.slice(1).forEach(([x, y]) => cr.lineTo(x, y));
            cr.setSourceRGBA(1, 1, 1, 1);
            cr.setLineWidth(px(2));
            cr.setLineJoin(1);
            cr.setLineCap(1);
            cr.stroke();
        }
        cr.$dispose();
    }
});
