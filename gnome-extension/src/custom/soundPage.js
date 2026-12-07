// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Sweekrit Bhatnagar

// The Sound tab: the default output's volume and mute, and every sound output (speakers, HDMI, Bluetooth headphones,
// AirPlay speakers) as a button that makes it the default. It shares Isle's AudioOutputs, GNOME's own mixer, so it
// always agrees with Quick Settings, and follows the mixer's signals instead of polling.

import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {VERTICAL, px} from '../compat.js';
import {Slider, icon, iconButton, label, ownIcon, setButtonIcon} from '../widgets.js';
import {PolledPage, box, note} from './polledPage.js';

const COLUMNS = 2;

export const SoundPage = GObject.registerClass(
class SoundPage extends PolledPage {
    _init(daemon, size, audio) {
        super._init(daemon, size, {name: 'sound', appId: 'gnome-sound-panel.desktop', pollMs: 60000, spacing: 10});
        this._audio = audio;
        this._outputsKey = null;

        const top = box('isle-volume-row isle-sound-volume');
        this._mute = iconButton('audio-volume-high-symbolic', 'isle-button-flat', () => audio.toggleMuted(),
            {size: 18, accessibleName: 'Mute'});
        top.add_child(this._mute);
        this._slider = new Slider({scrollStep: 0.05});
        this._slider.x_expand = true;
        this._slider.y_align = Clutter.ActorAlign.CENTER;
        this._slider.connect('value-changed', (_slider, value) => {
            // Over 100% (boosted in Settings) the slider stays full: its end leaves the boost be.
            if (value >= 1 && audio.volume > 1)
                return;
            audio.volume = value;
        });
        top.add_child(this._slider);
        this._level = label('', 'isle-volume-text');
        top.add_child(this._level);
        top.add_child(this.openButton());
        this.add_child(top);

        this._grid = new St.Viewport({style_class: 'isle-sound-outputs', x_expand: true,
            layout_manager: new Clutter.GridLayout({column_homogeneous: true})});
        // Scrolls with the wheel or touchpad when there are more outputs than the page holds (six on the Large
        // size), as the Devices page does: no scrollbar over the buttons.
        this._scroll = new St.ScrollView({style_class: 'isle-sound-scroll', x_expand: true, y_expand: true,
            hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.EXTERNAL});
        this._scroll.set_child(this._grid);
        this.add_child(this._scroll);
        this._empty = note('No sound outputs', {x_align: Clutter.ActorAlign.CENTER, y_expand: true,
            y_align: Clutter.ActorAlign.CENTER});
        this.add_child(this._empty);

        this._signals = [
            audio.connect('changed', () => this._showVolume()),
            audio.connect('outputs-changed', () => this._showOutputs()),
        ];
        this.connect('destroy', () => this._signals.forEach(id => audio.disconnect(id)));
        this._showVolume();
        this._showOutputs();
    }

    _showVolume() {
        const audio = this._audio;
        setButtonIcon(this._mute, audio.iconName);
        this._mute.accessible_name = audio.muted ? 'Unmute' : 'Mute';
        this._slider.value = audio.muted ? 0 : Math.min(1, audio.volume);
        this._level.text = audio.muted ? 'Muted' : `${Math.round(audio.volume * 100)}%`;
        this._slider.reactive = this._mute.reactive = audio.hasOutput;
    }

    /** One button per output, the default one checked, laid out in COLUMNS columns. */
    _showOutputs() {
        const outputs = this._audio.outputs;
        // The mixer reports changes the buttons do not show; they are built again only when theirs differ.
        const key = JSON.stringify(outputs.map(({id, name, detail, active}) => [id, name, detail, active]));
        if (key === this._outputsKey)
            return;
        this._outputsKey = key;
        this._grid.destroy_all_children();
        const layout = this._grid.layout_manager;
        layout.column_spacing = layout.row_spacing = px(6);
        outputs.forEach((output, index) => {
            const content = new St.BoxLayout({style_class: 'isle-output-row', x_expand: true});
            content.add_child(new St.Icon({gicon: output.gicon ? ownIcon(output.gicon) : icon('audio-speakers-symbolic'),
                fallback_icon_name: 'audio-speakers-symbolic', icon_size: 18, y_align: Clutter.ActorAlign.CENTER}));
            const words = new St.BoxLayout({...VERTICAL, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
            words.add_child(label(output.name, 'isle-output-name'));
            if (output.detail)
                words.add_child(label(output.detail, 'isle-output-detail'));
            content.add_child(words);
            content.add_child(new St.Icon({gicon: icon('isle-check-symbolic'), icon_size: 14,
                opacity: output.active ? 255 : 0, y_align: Clutter.ActorAlign.CENTER}));
            const button = new St.Button({style_class: `isle-output-button${output.active ? ' active' : ''}`,
                child: content, x_expand: true, can_focus: true,
                accessible_name: [output.name, output.detail].filter(Boolean).join(', ')});
            button.connect('clicked', () => this._audio.activate(output.id));
            layout.attach(button, index % COLUMNS, Math.floor(index / COLUMNS), 1, 1);
        });
        this._scroll.visible = outputs.length > 0;
        this._empty.visible = outputs.length === 0;
    }

    async refresh() {
        this._showVolume();
        this._showOutputs();
    }
});
