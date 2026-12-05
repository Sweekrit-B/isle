// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Sweekrit Bhatnagar

// The fork's own tabs, after Isle's. Upstream code touches this list in three places only: the controller makes the
// pages and puts them last in the tab order, and the open island takes their icons and names from CUSTOM_TABS.
// Hide one with: gsettings set org.gnome.shell.extensions.isle hidden-pages "['system']" (plus any already hidden).

import {SystemPage} from './systemPage.js';

export const CUSTOM_PAGES = [
    {name: 'system', icon: 'isle-chip', label: 'System', make: (daemon, size) => new SystemPage(daemon, size)},
];

export const CUSTOM_TABS = Object.fromEntries(CUSTOM_PAGES.map(({name, icon, label}) => [name, {icon, label}]));
