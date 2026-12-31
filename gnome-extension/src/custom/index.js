// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Sweekrit Bhatnagar

// The fork's own tabs, after Isle's. Upstream code touches this list in three places only: the controller makes the
// pages (giving them its shared sound outputs) and puts them last in the tab order, and the open island takes their icons and names from CUSTOM_TABS.
// Hide one with: gsettings set org.gnome.shell.extensions.isle hidden-pages "['monitor']" (plus any already hidden).

import {LedsPage} from './ledsPage.js';
import {RogPage} from './rogPage.js';
import {SonyPage} from './sonyPage.js';
import {SoundPage} from './soundPage.js';
import {MonitorPage} from './systemPage.js';

export const CUSTOM_PAGES = [
    {name: 'rog', icon: 'isle-rog', label: 'ROG', make: (daemon, size) => new RogPage(daemon, size)},
    {name: 'monitor', icon: 'isle-chip', label: 'Monitor', make: (daemon, size) => new MonitorPage(daemon, size)},
    {name: 'leds', icon: 'isle-bulb', label: 'LEDs', make: (daemon, size) => new LedsPage(daemon, size)},
    {name: 'sony', icon: 'isle-sony', label: 'Sony', make: (daemon, size) => new SonyPage(daemon, size)},
    {name: 'sound', icon: 'isle-custom-sound', label: 'Sound',
        make: (daemon, size, audio) => new SoundPage(daemon, size, audio)},
];

export const CUSTOM_TABS = Object.fromEntries(CUSTOM_PAGES.map(({name, icon, label}) => [name, {icon, label}]));
