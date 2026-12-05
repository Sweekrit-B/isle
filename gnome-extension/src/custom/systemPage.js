// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Sweekrit Bhatnagar

// The System tab: CPU, GPU and memory use with temperatures, battery power draw and fan speeds, read-only. It reads
// /proc and /sys, and asks nvidia-smi only while the discrete GPU is already awake (asking would wake it). It polls
// only while the tab is on screen, and every read is asynchronous.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {LevelBar, label, pillButton} from '../widgets.js';
import {Page} from '../pages/page.js';
import {findApp, readText, run} from './io.js';
import {
    batteryText, batteryWatts, cpuShare, degrees, fansText, memory, parseCpuStat, parseMeminfo, parseNvidiaSmi,
    percent, sysNumber,
} from './systemRules.js';

const POLL_MS = 2000;
/** The full app the Open button starts. */
const APP_ID = 'io.missioncenter.MissionCenter.desktop';
/** How many hwmon and DRM entries to look through. */
const HWMON_MAX = 24;
const DRM_MAX = 4;
const BAR_WIDTH = 220;

const NVIDIA = '0x10de';
const AMD = '0x1002';

export const SystemPage = GObject.registerClass(
class SystemPage extends Page {
    _init(daemon, {height}) {
        super._init(daemon, {
            style_class: 'isle-page isle-system',
            layout_manager: new Clutter.BoxLayout({orientation: Clutter.Orientation.VERTICAL}),
            height,
        });
        this.name = 'system';
        this._cancellable = null;
        this._sources = null;
        this._lastCpu = null;

        const bar = new St.BoxLayout({style_class: 'isle-system-bar'});
        bar.add_child(label('System', 'isle-system-heading', {x_expand: true}));
        this._open = pillButton('Open app', 'isle-pill-small', () => this._openApp());
        bar.add_child(this._open);
        this.add_child(bar);

        this._cpu = this._meterRow('CPU');
        this._gpu = this._meterRow('GPU');
        this._ram = this._meterRow('RAM');
        this._battery = this._textRow('Battery');
        this._fans = this._textRow('Fans');

        this.connect('destroy', () => this._cancellable?.cancel());
    }

    onActivate() {
        this._open.visible = findApp(APP_ID) !== null;
        this._cancellable = new Gio.Cancellable();
        this._poll(this._cancellable);
    }

    onDeactivate() {
        this._cancellable?.cancel();
        this._cancellable = null;
        // The next showing starts a fresh CPU sample rather than averaging over the time away.
        this._lastCpu = null;
    }

    _meterRow(name) {
        const row = new St.BoxLayout({style_class: 'isle-system-row'});
        const title = label(name, 'isle-system-name');
        const meter = new LevelBar({width: BAR_WIDTH, styleClass: 'isle-system-level'});
        const value = label('—', 'isle-system-value', {x_expand: true, x_align: Clutter.ActorAlign.END});
        row.add_child(title);
        row.add_child(meter);
        row.add_child(value);
        this.add_child(row);
        return {title, meter, value};
    }

    _textRow(name) {
        const row = new St.BoxLayout({style_class: 'isle-system-row'});
        row.add_child(label(name, 'isle-system-name'));
        const value = label('—', 'isle-system-value', {x_expand: true, x_align: Clutter.ActorAlign.END});
        row.add_child(value);
        this.add_child(row);
        return {value};
    }

    _openApp() {
        findApp(APP_ID)?.activate();
        this.emit('request-close');
    }

    async _poll(cancellable) {
        let sample = null;
        try {
            sample = await this._sample(cancellable);
        } catch (error) {
            console.error(`Isle System tab: ${error}`);
        }
        if (this._destroyed || cancellable.is_cancelled() || !this.active)
            return;
        if (sample)
            this._show(sample);
        this.later('poll', POLL_MS, () => this._poll(cancellable));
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
        this._battery.value.text = batteryText(battery);
        this._fans.value.text = fansText(fans);
    }
});
