// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Sweekrit Bhatnagar

// The System tab: CPU, GPU and memory use with temperatures, battery power draw and fan speeds, and the
// CoolerControl mode, the one thing it changes. It reads
// /proc and /sys, and asks nvidia-smi only while the discrete GPU is already awake (asking would wake it). It polls
// only while the tab is on screen, and every read is asynchronous.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';

import {LevelBar} from '../widgets.js';
import {http, readText, run} from './io.js';
import {PolledPage, row, segmented, value} from './polledPage.js';
import {
    activeModeUid, batteryText, batteryWatts, cpuShare, degrees, fansText, memory, parseCpuStat, parseMeminfo,
    parseNvidiaSmi, percent, sysNumber,
} from './systemRules.js';

/** How many hwmon and DRM entries to look through. */
const HWMON_MAX = 24;
const DRM_MAX = 4;
const BAR_WIDTH = 220;
/** CoolerControl modes shown as buttons; more are switched in its app. */
const MODES_SHOWN = 4;

const NVIDIA = '0x10de';
const AMD = '0x1002';

const COOLERCONTROL = 'http://127.0.0.1:11987';
/** A CoolerControl access token with write access (Access Protection → Access Tokens), alone in this file, mode 0600. */
export const TOKEN_PATH = GLib.build_filenamev([GLib.get_user_config_dir(), 'isle-custom', 'coolercontrol-token']);

export const SystemPage = GObject.registerClass(
class SystemPage extends PolledPage {
    _init(daemon, size) {
        super._init(daemon, size, {name: 'system', title: 'System', appId: 'io.missioncenter.MissionCenter.desktop',
            pollMs: 2000});
        this._sources = null;
        this._lastCpu = null;
        this._token = undefined;
        this._modes = null;

        this._cpu = this._meterRow('CPU');
        this._gpu = this._meterRow('GPU');
        this._ram = this._meterRow('RAM');
        this._fans = value();
        row(this.body, 'Fans', this._fans);
        this._coolingNote = value();
        this._modeSwitch = null;
        this._coolingRow = row(this.body, 'Cooling', this._coolingNote);
    }

    onActivate() {
        // The token and modes are read again each showing, so changes made while the tab was away are picked up.
        this._token = undefined;
        this._modes = null;
        super.onActivate();
    }

    onDeactivate() {
        super.onDeactivate();
        // The next showing starts a fresh CPU sample rather than averaging over the time away.
        this._lastCpu = null;
    }

    _meterRow(name) {
        const meter = new LevelBar({width: BAR_WIDTH, styleClass: 'isle-custom-level'});
        const text = value();
        const box = row(this.body, name, meter, text);
        return {title: box.get_first_child(), meter, value: text};
    }

    async refresh(cancellable) {
        const [sample, cooling] = await Promise.all([this._sample(cancellable), this._cooling(cancellable)]);
        if (!this.alive(cancellable))
            return;
        this._show(sample);
        this._showCooling(cooling);
    }

    /** Where the sensors are: found once, as hwmon numbers change between boots. */
    async _findSources(cancellable) {
        const indices = n => [...Array(n).keys()];
        const hwmonNames = await Promise.all(indices(HWMON_MAX).map(i =>
            readText(`/sys/class/hwmon/hwmon${i}/name`, cancellable)));
        const hwmon = name => {
            const at = hwmonNames.findIndex(each => each?.trim() === name);
            return at < 0 ? null : `/sys/class/hwmon/hwmon${at}`;
        };
        const vendors = await Promise.all(indices(DRM_MAX).map(i =>
            readText(`/sys/class/drm/card${i}/device/vendor`, cancellable)));
        const card = vendor => {
            const at = vendors.findIndex(each => each?.trim() === vendor);
            return at < 0 ? null : `/sys/class/drm/card${at}/device`;
        };
        const fanDir = hwmon('asus');
        const fanLabels = fanDir
            ? await Promise.all([1, 2, 3, 4].map(i => readText(`${fanDir}/fan${i}_label`, cancellable)))
            : [];
        return {
            cpuTemp: hwmon('k10temp') ?? hwmon('coretemp'),
            fans: fanLabels.map((text, i) => text && {label: text.trim(), path: `${fanDir}/fan${i + 1}_input`})
                .filter(Boolean),
            nvidia: card(NVIDIA),
            amd: card(AMD),
        };
    }

    async _sample(cancellable) {
        this._sources ??= await this._findSources(cancellable);
        const {cpuTemp, fans, nvidia, amd} = this._sources;
        const [stat, meminfo, temp, uevent, dgpuState, igpuBusy, ...rpms] = await Promise.all([
            readText('/proc/stat', cancellable),
            readText('/proc/meminfo', cancellable),
            cpuTemp ? readText(`${cpuTemp}/temp1_input`, cancellable) : null,
            readText('/sys/class/power_supply/BAT1/uevent', cancellable)
                .then(text => text ?? readText('/sys/class/power_supply/BAT0/uevent', cancellable)),
            nvidia ? readText(`${nvidia}/power/runtime_status`, cancellable) : null,
            amd ? readText(`${amd}/gpu_busy_percent`, cancellable) : null,
            ...fans.map(fan => readText(fan.path, cancellable)),
        ]);
        // Only an awake dGPU is asked: nvidia-smi would wake a suspended one.
        const dgpuAwake = dgpuState?.trim() === 'active';
        const dgpu = dgpuAwake
            ? parseNvidiaSmi(await run(['nvidia-smi', '--query-gpu=utilization.gpu,temperature.gpu,power.draw',
                '--format=csv,noheader,nounits'], cancellable))
            : null;

        const cpu = parseCpuStat(stat);
        const share = cpuShare(this._lastCpu, cpu);
        this._lastCpu = cpu;
        return {
            cpu: {share, temp: sysNumber(temp, 1000)},
            gpu: {hasDgpu: Boolean(nvidia), dgpuAwake, dgpu, igpu: sysNumber(igpuBusy, 100)},
            mem: parseMeminfo(meminfo),
            battery: batteryWatts(uevent),
            fans: fans.map((fan, i) => ({label: fan.label, rpm: sysNumber(rpms[i])})),
        };
    }

    _show({cpu, gpu, mem, battery, fans}) {
        this._cpu.meter.level = cpu.share ?? 0;
        this._cpu.value.text = [percent(cpu.share), degrees(cpu.temp)].filter(Boolean).join(' · ');

        if (gpu.dgpu) {
            const {share, temp, watts} = gpu.dgpu;
            this._gpu.title.text = 'GPU';
            this._gpu.meter.level = share ?? 0;
            this._gpu.value.text = [percent(share), degrees(temp), watts === null ? '' : `${Math.round(watts)} W`]
                .filter(Boolean).join(' · ');
        } else {
            // On the integrated GPU: say whether the dGPU sleeps, is on without nvidia-smi answering, or is missing.
            this._gpu.title.text = 'iGPU';
            this._gpu.meter.level = gpu.igpu ?? 0;
            const dgpu = !gpu.hasDgpu ? '' : gpu.dgpuAwake ? 'dGPU on' : 'dGPU asleep';
            this._gpu.value.text = [percent(gpu.igpu), dgpu].filter(Boolean).join(' · ');
        }

        this._ram.meter.level = mem ? mem.used / mem.total : 0;
        this._ram.value.text = mem ? memory(mem) : '—';
        // Battery draw sits beside the heading, which leaves the rows room for cooling.
        this.status = `Battery ${batteryText(battery)}`;
        this._fans.text = fansText(fans);
    }

    /** CoolerControl's modes and the active one, or why they cannot be shown. */
    async _cooling(cancellable) {
        if (this._token === undefined)
            this._token = (await readText(TOKEN_PATH, cancellable))?.trim() || null;
        if (!this._token)
            return {note: 'Add a CoolerControl token'};
        const headers = {Authorization: `Bearer ${this._token}`};
        if (!this._modes) {
            const reply = await http('GET', `${COOLERCONTROL}/modes`, {headers}, cancellable);
            if (!reply)
                return {note: 'CoolerControl not running'};
            if (reply.status === 401 || reply.status === 403)
                return {note: 'Token rejected'};
            try {
                this._modes = (JSON.parse(reply.text).modes ?? []).map(({uid, name}) => [uid, name]);
            } catch {
                return {note: 'Unreadable reply'};
            }
        }
        const active = await http('GET', `${COOLERCONTROL}/modes-active`, {headers}, cancellable);
        let uid = null;
        try {
            uid = active?.status === 200 ? activeModeUid(JSON.parse(active.text)) : null;
        } catch {}
        return {modes: this._modes, uid};
    }

    _showCooling({note, modes, uid}) {
        const shown = !note && modes?.length > 0;
        this._coolingNote.visible = !shown;
        this._coolingNote.text = note ?? 'No modes in CoolerControl';
        if (!shown) {
            if (this._modeSwitch)
                this._modeSwitch.visible = false;
            return;
        }
        const keys = modes.map(([key]) => key).join();
        if (keys !== this._modeKeys) {
            this._modeKeys = keys;
            this._modeSwitch?.destroy();
            this._modeSwitch = segmented(modes.slice(0, MODES_SHOWN), key => this._setMode(key));
            this._modeSwitch.x_expand = true;
            this._modeSwitch.x_align = Clutter.ActorAlign.END;
            this._coolingRow.add_child(this._modeSwitch);
        }
        this._modeSwitch.visible = true;
        this._modeSwitch.select(uid);
    }

    _setMode(uid) {
        this._modeSwitch.select(uid);
        this.act(cancellable => http('POST', `${COOLERCONTROL}/modes-active/${encodeURIComponent(uid)}`,
            {headers: {Authorization: `Bearer ${this._token}`}}, cancellable));
    }
});
