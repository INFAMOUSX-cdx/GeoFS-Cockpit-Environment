// ==UserScript==
// @name         GeoFS Cockpit Environment
// @namespace    geofs-cockpit-environment
// @version      2.1.0
// @description  Real 3D cockpit lighting for GeoFS with a redesigned minimal avionics dashboard, automatic day/night, display brightness and per-aircraft profiles.
// @match        https://*.geo-fs.com/*
// @match        https://geo-fs.com/*
// @grant        none
// @run-at       document-idle
// @license      MIT
// ==/UserScript==

(function () {
  'use strict';
  if (window.top !== window.self) return; // ignore iframes
  console.log('[CockpitEnv] userscript v2.1.0 loaded on', location.href);

  /* ------------------------------ config ------------------------------ */
  const CFG = {
    tickMs: 1000,            // sun / aircraft re-check
    lightMs: 100,            // smooth fade of the 3D light
    scanEveryMs: 10000,      // how often to look for the aircraft's 3D models
    overlayZ: 4,             // z-index of the 2D overlays (they never block clicks)
    saveDebounceMs: 500,
    guardFrames: 150,        // frames that must render fine after the 3D light is attached
    storeKey: 'geofs_cockpit_env_v2',   // new key: v1 settings (which dimmed things) are not carried over
  };

  const GROUP_KEYS = ['pfd', 'nd', 'mfd', 'other'];
  const GROUP_LABEL = { pfd: 'PFD', nd: 'ND', mfd: 'MFD / EICAS', other: 'Other' };
  const GROUP_SHORT = { pfd: 'PFD', nd: 'ND', mfd: 'MFD', other: 'Oth' };
  const DEFAULT_OTHER_SELECTORS = ['.geofs-instruments', '.geofs-instrument'];

  const LIGHT_COLORS = {
    white: { label: 'White',               rgb: '255,255,255' },
    warm:  { label: 'Warm white',          rgb: '255,214,160' },
    cool:  { label: 'Cool white',          rgb: '200,225,255' },
    amber: { label: 'Amber',               rgb: '255,176,64' },
    red:   { label: 'Red (night vision)',  rgb: '255,48,36' },
    green: { label: 'Green',               rgb: '90,255,130' },
    blue:  { label: 'Blue',                rgb: '90,150,255' },
  };

  const uniform = (v) => ({ pfd: v, nd: v, mfd: v, other: v });
  // brightness of the 2D displays at night (day is always 1.0 unless noted). Default: NOT dimmed.
  const BRIGHT_PRESETS = {
    full:      { label: 'Always visible', day: uniform(1),   night: uniform(1) },
    realistic: { label: 'Realistic',      day: uniform(1),   night: uniform(0.7) },
    dim:       { label: 'Dim',            day: uniform(1),   night: uniform(0.4) },
    nightops:  { label: 'Night ops',      day: uniform(1),   night: uniform(0.2) },
    daylight:  { label: 'High daylight',  day: uniform(1.3), night: uniform(1) },
  };

  // quick looks for the 3D light
  const LIGHT_PRESETS = {
    dome:   { label: 'Dome light',    preset: 'warm',  intensity: 1.3, radius: 6,  panelFocus: 0.2 },
    bright: { label: 'See everything', preset: 'white', intensity: 2.6, radius: 11, panelFocus: 0.0 },
    panel:  { label: 'Red panel',     preset: 'red',   intensity: 1.8, radius: 5,  panelFocus: 0.7 },
  };

  const MODES = {
    auto:   { label: 'Auto (sun position)' },
    day:    { label: 'Day',          el: 45 },
    golden: { label: 'Golden hour',  el: 4 },
    sunset: { label: 'Sunrise / sunset', el: 0 },
    dusk:   { label: 'Dusk / dawn',  el: -5 },
    night:  { label: 'Night',        el: -30 },
    custom: { label: 'Custom sun elevation' },
  };

  const FAMILIES = [
    { key: 'A350',  re: /a[-\s]?350/i,                         tpl: { light: { preset: 'cool',  intensity: 1.4, radius: 6 } } },
    { key: 'B777',  re: /777/,                                 tpl: { light: { preset: 'warm',  intensity: 1.4, radius: 6 } } },
    { key: 'A320',  re: /a[-\s]?32[01]|a[-\s]?31[89]/i,        tpl: { light: { preset: 'cool',  intensity: 1.3, radius: 5 } } },
    { key: 'B737',  re: /737/,                                 tpl: { light: { preset: 'warm',  intensity: 1.3, radius: 5 } } },
    { key: 'B747',  re: /747/,                                 tpl: { light: { preset: 'amber', intensity: 1.4, radius: 6 } } },
    { key: 'B787',  re: /787/,                                 tpl: { light: { preset: 'cool',  intensity: 1.4, radius: 6 } } },
    { key: 'A380',  re: /a[-\s]?380/i,                         tpl: { light: { preset: 'cool',  intensity: 1.4, radius: 6 } } },
    { key: 'A330',  re: /a[-\s]?330/i,                         tpl: { light: { preset: 'cool',  intensity: 1.3, radius: 6 } } },
    { key: 'C172',  re: /172|cessna/i,                         tpl: { light: { preset: 'red',   intensity: 1.8, radius: 3.5, panelFocus: 0.5 } } },
    { key: 'Fighter', re: /f[-\s]?(14|15|16|18|22|35)|fighter|mig|su[-\s]?\d+|eurofighter|rafale/i, tpl: { light: { preset: 'green', intensity: 1.6, radius: 3, panelFocus: 0.4 } } },
  ];

  /* ------------------------------ helpers ------------------------------ */
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const smoothstep = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const clone = (o) => JSON.parse(JSON.stringify(o));
  function deepMerge(base, over) {
    const out = clone(base);
    (function rec(dst, src) {
      Object.keys(src || {}).forEach((k) => {
        if (isObj(src[k]) && isObj(dst[k])) rec(dst[k], src[k]);
        else dst[k] = clone({ v: src[k] }).v;
      });
    })(out, over);
    return out;
  }
  function G() { try { return typeof geofs !== 'undefined' ? geofs : window.geofs; } catch (e) { return undefined; } }
  function W() { try { return typeof weather !== 'undefined' ? weather : window.weather; } catch (e) { return undefined; } }
  function CS() { try { return typeof Cesium !== 'undefined' ? Cesium : window.Cesium; } catch (e) { return undefined; } }

  /* ------------------------------ profiles & storage ------------------------------ */
  function baseProfile() {
    const p = BRIGHT_PRESETS.full;
    return {
      preset: 'full',
      brightness: {                                          // 2D on-screen displays (selectors below)
        pfd:   { day: p.day.pfd,   night: p.night.pfd },
        nd:    { day: p.day.nd,    night: p.night.nd },
        mfd:   { day: p.day.mfd,   night: p.night.mfd },
        other: { day: p.day.other, night: p.night.other },
      },
      light: { on: true, always: false, preset: 'warm', intensity: 1.3, radius: 6, panelFocus: 0.2 },   // REAL 3D cockpit light
      overlay: { glow: { on: false, preset: 'warm', intensity: 0.3 }, dim: 0, twilight: 0.6 },          // 2D screen effects
      selectors: { pfd: [], nd: [], mfd: [], other: [] },
    };
  }

  function loadStore() {
    let s = {};
    try { s = JSON.parse(localStorage.getItem(CFG.storeKey)) || {}; } catch (e) { s = {}; }
    return {
      enabled: s.enabled !== false,
      mode: MODES[s.mode] ? s.mode : 'auto',
      customEl: isFinite(s.customEl) ? s.customEl : -5,
      ui: isObj(s.ui) ? s.ui : {},
      template: isObj(s.template) ? s.template : null,
      profiles: isObj(s.profiles) ? s.profiles : {},
      light3d: isObj(s.light3d) ? s.light3d : { disabled: false, pending: null },
    };
  }
  const store = loadStore();

  let saveTimer = null;
  function saveNow() {
    clearTimeout(saveTimer); saveTimer = null;
    try { localStorage.setItem(CFG.storeKey, JSON.stringify(store)); } catch (e) { /* storage may be unavailable */ }
  }
  function saveSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, CFG.saveDebounceMs); }

  function sanitizeProfile(p) {
    GROUP_KEYS.forEach((g) => {
      p.brightness[g].day = clamp(+p.brightness[g].day || 1, 0.1, 1.6);
      p.brightness[g].night = clamp(isFinite(p.brightness[g].night) ? +p.brightness[g].night : 1, 0.02, 1.6);
      p.selectors[g] = Array.isArray(p.selectors[g]) ? p.selectors[g].filter((x) => typeof x === 'string') : [];
    });
    const L = p.light;
    L.on = L.on !== false; L.always = !!L.always;
    L.intensity = clamp(isFinite(L.intensity) ? +L.intensity : 1.3, 0, 4);
    L.radius = clamp(isFinite(L.radius) ? +L.radius : 6, 1, 15);
    L.panelFocus = clamp(isFinite(L.panelFocus) ? +L.panelFocus : 0.2, 0, 1);
    if (!LIGHT_COLORS[L.preset]) L.preset = 'warm';
    const o = p.overlay;
    o.dim = clamp(isFinite(o.dim) ? +o.dim : 0, 0, 0.8);
    o.twilight = clamp(isFinite(o.twilight) ? +o.twilight : 0.6, 0, 1);
    o.glow.intensity = clamp(isFinite(o.glow.intensity) ? +o.glow.intensity : 0.3, 0, 1);
    if (!LIGHT_COLORS[o.glow.preset]) o.glow.preset = 'warm';
    return p;
  }

  function getProfile(key) {
    if (!store.profiles[key]) {
      let p = baseProfile();
      const fam = FAMILIES.find((f) => f.key === key);
      if (fam) p = deepMerge(p, fam.tpl);
      if (store.template) p = deepMerge(p, store.template);
      p.selectors = { pfd: [], nd: [], mfd: [], other: DEFAULT_OTHER_SELECTORS.slice() };
      store.profiles[key] = sanitizeProfile(p);
      saveSoon();
    } else {
      store.profiles[key] = sanitizeProfile(deepMerge(baseProfile(), store.profiles[key]));
    }
    return store.profiles[key];
  }

  /* ------------------------------ aircraft detection ------------------------------ */
  function aircraftInfo() {
    try {
      const inst = G().aircraft.instance;
      const rec = inst.aircraftRecord || {}, def = inst.definition || {};
      const name = String(rec.name || def.name || inst.name || '').trim();
      const id = rec.id != null ? rec.id : (inst.id != null ? inst.id : '');
      if (!name && id === '') return null;
      return { name: name, id: id };
    } catch (e) { return null; }
  }
  function profileKeyFor(info) {
    if (!info) return null;
    const hay = (info.name || '') + ' ' + (info.id === '' ? '' : info.id);
    for (let i = 0; i < FAMILIES.length; i++) if (FAMILIES[i].re.test(hay)) return FAMILIES[i].key;
    const slug = String(info.name || info.id || 'unknown').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return slug || 'unknown';
  }

  /* ------------------------------ sun position (NOAA algorithm) ------------------------------ */
  function sunPosition(date, latDeg, lonDeg) {
    const rad = Math.PI / 180, deg = 180 / Math.PI;
    const jd = date.getTime() / 86400000 + 2440587.5, T = (jd - 2451545) / 36525;
    const L0 = ((280.46646 + T * (36000.76983 + T * 0.0003032)) % 360 + 360) % 360;
    const M = 357.52911 + T * (35999.05029 - 0.0001537 * T), Mr = M * rad;
    const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
    const C = Math.sin(Mr) * (1.914602 - T * (0.004817 + 0.000014 * T)) + Math.sin(2 * Mr) * (0.019993 - 0.000101 * T) + Math.sin(3 * Mr) * 0.000289;
    const omega = 125.04 - 1934.136 * T;
    const lambda = L0 + C - 0.00569 - 0.00478 * Math.sin(omega * rad);
    const eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
    const eps = eps0 + 0.00256 * Math.cos(omega * rad);
    const decl = Math.asin(Math.sin(eps * rad) * Math.sin(lambda * rad));
    const y = Math.tan(eps * rad / 2) ** 2, L0r = L0 * rad;
    const eqTime = 4 * deg * (y * Math.sin(2 * L0r) - 2 * e * Math.sin(Mr) + 4 * e * y * Math.sin(Mr) * Math.cos(2 * L0r) - 0.5 * y * y * Math.sin(4 * L0r) - 1.25 * e * e * Math.sin(2 * Mr));
    const minutes = date.getUTCHours() * 60 + date.getUTCMinutes() + date.getUTCSeconds() / 60 + date.getUTCMilliseconds() / 60000;
    let tst = (minutes + eqTime + 4 * lonDeg) % 1440; if (tst < 0) tst += 1440;
    const ha = tst / 4 - 180, lat = latDeg * rad, har = ha * rad;
    const el = Math.asin(clamp(Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(har), -1, 1)) * deg;
    const az = (Math.atan2(Math.sin(har), Math.cos(har) * Math.sin(lat) - Math.tan(decl) * Math.cos(lat)) * deg + 180 + 360) % 360;
    return { el: el, az: az, morning: ha < 0 };
  }

  function simTime() {
    try {
      const v = G().api.viewer, C = CS();
      if (v && v.clock && C && C.JulianDate) {
        const d = C.JulianDate.toDate(v.clock.currentTime);
        if (d && isFinite(d.getTime())) return { date: d, src: 'sim clock' };
      }
    } catch (e) { /* fall through */ }
    return { date: new Date(), src: 'system clock' };
  }

  function getPose() {
    try {
      const g = G();
      const lla = g.aircraft.instance.llaLocation;
      if (!Array.isArray(lla) || !isFinite(lla[0]) || !isFinite(lla[1])) return null;
      const h = g.animation && g.animation.values ? g.animation.values.heading360 : undefined;
      return { lat: lla[0], lon: lla[1], hdg: isFinite(h) ? h : 0 };
    } catch (e) { return null; }
  }

  /* ------------------------------ environment model ------------------------------ */
  function phaseName(el, morning) {
    if (el < -12) return 'Night';
    if (el < -0.8) return morning ? 'Dawn' : 'Dusk';
    if (el < 3) return morning ? 'Sunrise' : 'Sunset';
    if (el < 10) return 'Golden hour';
    return 'Day';
  }

  function computeEnv() {
    const pose = getPose(), t = simTime();
    let el, az = 180, morning = false, src = t.src;
    const sun = pose ? sunPosition(t.date, pose.lat, pose.lon) : null;
    if (store.mode === 'auto') {
      if (sun) { el = sun.el; az = sun.az; morning = sun.morning; }
      else { el = 45; src = 'no position (assuming day)'; }
    } else {
      el = store.mode === 'custom' ? store.customEl : MODES[store.mode].el;
      if (sun) { az = sun.az; morning = sun.morning; }
      src = 'manual: ' + MODES[store.mode].label;
    }
    const dayF = smoothstep(el, -8, 6);
    let cloud = 0;
    if (store.mode === 'auto') { try { const c = W().definition.cloudCover; if (isFinite(c)) cloud = clamp(c, 0, 1); } catch (e) { /* ignore */ } }
    const ext = dayF * (1 - 0.18 * cloud);
    const tw = Math.exp(-Math.pow((el - 1.5) / 5.5, 2));
    const rel = pose ? ((az - pose.hdg + 540) % 360) - 180 : 0;
    return { el: el, az: az, morning: morning, dayF: dayF, ext: ext, tw: tw, rel: rel, phase: phaseName(el, morning), src: src, cloud: cloud };
  }

  /* ====================================================================== */
  /*  REAL 3D COCKPIT LIGHT                                                  */
  /* ====================================================================== */
  // A light attached to the aircraft's own 3D model through Cesium's CustomShader. It works like a lamp at the
  // pilot's eye: every surface of the aircraft within `radius` metres of the camera gets extra light (its own
  // texture colour x the lamp colour), fading out with distance. Because it is measured from the camera it only
  // affects the cockpit in cockpit view and does nothing to the outside of the aircraft from the chase camera.
  const FRAG = [
    'void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material)',
    '{',
    '  vec3 p = fsInput.attributes.positionEC;',
    '  float d = length(p);',
    '  float fall = 1.0 - smoothstep(u_radius * 0.3, u_radius, d);',
    '  float below = 1.0 - smoothstep(-0.6, 0.3, normalize(p).y);',
    '  float focus = mix(1.0, below, u_panelFocus);',
    '  material.emissive += material.diffuse * u_color * (u_strength * fall * focus);',
    '}',
  ].join('\n');

  const cl = {
    map: new Map(),        // Cesium.Model -> {mode:'shader'|'fallback', shader, orig}
    method: 'none',        // what is actually in use
    models: 0,
    lastScan: 0,
    target: 0, cur: 0,     // light strength: where it should be / where it is (smoothed)
    rgb: [1, 1, 1], radius: 6, focus: 0.2,
    pushed: null,          // last values pushed to the GPU
    error: null,
    frames: 0, guarded: false,
  };

  function isModel(x) { const C = CS(); return !!(C && C.Model && x && typeof x === 'object' && x instanceof C.Model); }

  // find the Cesium models that make up the aircraft (body, cockpit, ...)
  function findModels() {
    const found = [], seen = new Set();
    const SKIP = /^(viewer|scene|camera|context|parent|_parent|ownerDocument|window|document|aircraftRecord|definition)$/;
    let nodes = 0;
    try {
      const inst = G().aircraft.instance;
      const q = [[inst, 0]];
      while (q.length && nodes < 3500) {
        const pair = q.shift(), x = pair[0], depth = pair[1];
        if (!x || typeof x !== 'object' || seen.has(x) || x.nodeType) continue;
        seen.add(x); nodes++;
        if (isModel(x)) { found.push(x); continue; }          // a model is a leaf: don't dig into Cesium internals
        if (depth >= 6) continue;
        const keys = Array.isArray(x) ? x.map((_, i) => i) : Object.keys(x);
        for (let i = 0; i < keys.length; i++) {
          const k = keys[i];
          if (typeof k === 'string' && SKIP.test(k)) continue;
          let v; try { v = x[k]; } catch (e) { continue; }
          if (v && typeof v === 'object') q.push([v, depth + 1]);
        }
      }
    } catch (e) { /* aircraft not ready */ }

    if (!found.length) {          // fallback: models in the scene that surround the camera
      try {
        const v = G().api.viewer, C = CS(), prims = v.scene.primitives;
        for (let i = 0; i < prims.length; i++) {
          const m = prims.get(i);
          if (isModel(m) && m.boundingSphere && C.Cartesian3.distance(m.boundingSphere.center, v.camera.positionWC) < m.boundingSphere.radius + 12) found.push(m);
        }
      } catch (e) { /* ignore */ }
    }
    return found;
  }

  function attachModel(model) {
    if (cl.map.has(model)) return;
    const C = CS(), rec = { mode: null, shader: null, orig: {} };
    if (C.CustomShader && C.UniformType && 'customShader' in model && !model.customShader) {
      try {
        rec.shader = new C.CustomShader({
          uniforms: {
            u_strength:   { type: C.UniformType.FLOAT, value: 0 },
            u_radius:     { type: C.UniformType.FLOAT, value: 6 },
            u_panelFocus: { type: C.UniformType.FLOAT, value: 0 },
            u_color:      { type: C.UniformType.VEC3,  value: new C.Cartesian3(1, 1, 1) },
          },
          fragmentShaderText: FRAG,
        });
        rec.orig.customShader = model.customShader;
        model.customShader = rec.shader;
        rec.mode = 'shader';
      } catch (e) { rec.shader = null; cl.error = 'shader: ' + (e && e.message); }
    }
    if (!rec.mode) {              // older Cesium (or the model already has a custom shader): brighten its own lighting instead
      rec.mode = 'fallback';
      try {
        if ('lightColor' in model) rec.orig.lightColor = model.lightColor;
        if (model.imageBasedLighting && 'luminanceAtZenith' in model.imageBasedLighting) rec.orig.lum = model.imageBasedLighting.luminanceAtZenith;
        else if ('luminanceAtZenith' in model) rec.orig.lumOld = model.luminanceAtZenith;
        if ('imageBasedLightingFactor' in model) rec.orig.ibl = model.imageBasedLightingFactor;
      } catch (e) { /* ignore */ }
    }
    cl.map.set(model, rec);
  }

  function pushToModel(model, rec, s) {
    const C = CS();
    if (rec.mode === 'shader') {
      rec.shader.setUniform('u_strength', s);
      rec.shader.setUniform('u_radius', cl.radius);
      rec.shader.setUniform('u_panelFocus', cl.focus);
      rec.shader.setUniform('u_color', new C.Cartesian3(cl.rgb[0], cl.rgb[1], cl.rgb[2]));
    } else {
      const on = s > 0.01, k = 1 + 2 * s;
      if ('lightColor' in model) model.lightColor = on ? new C.Cartesian3(k * cl.rgb[0], k * cl.rgb[1], k * cl.rgb[2]) : rec.orig.lightColor;
      if (model.imageBasedLighting && 'luminanceAtZenith' in model.imageBasedLighting) model.imageBasedLighting.luminanceAtZenith = on ? 0.2 + 1.5 * s : rec.orig.lum;
      else if ('luminanceAtZenith' in model) model.luminanceAtZenith = on ? 0.2 + 1.5 * s : rec.orig.lumOld;
      if ('imageBasedLightingFactor' in model) model.imageBasedLightingFactor = on ? new C.Cartesian2(1 + s, 1 + s) : rec.orig.ibl;
    }
  }

  function detachModel(model, rec, destroyed) {
    try {
      if (!destroyed) {
        if (rec.mode === 'shader') model.customShader = rec.orig.customShader;
        else pushToModel(model, rec, 0);
      }
    } catch (e) { /* model may already be gone */ }
    cl.map.delete(model);
  }
  function detachAll() { Array.from(cl.map.keys()).forEach((m) => detachModel(m, cl.map.get(m), false)); cl.method = 'none'; cl.pushed = null; }

  function lightingAllowed() { return store.enabled && !store.light3d.disabled && state.profile && state.profile.light.on; }

  function scanModels(force) {
    const now = Date.now();
    if (!force && now - cl.lastScan < CFG.scanEveryMs) return;
    cl.lastScan = now;
    if (!CS() || !G()) return;
    const found = findModels(), set = new Set(found);
    Array.from(cl.map.keys()).forEach((m) => { if (!set.has(m)) detachModel(m, cl.map.get(m), true); });   // models of a previous aircraft
    cl.models = found.length;
    if (!lightingAllowed()) return;
    if (found.length && !cl.map.size && !store.light3d.pending) { store.light3d.pending = Date.now(); saveNow(); }   // crash guard: cleared after a few good frames
    found.forEach(attachModel);
    const modes = Array.from(cl.map.values()).map((r) => r.mode);
    cl.method = !modes.length ? 'none' : (modes.every((x) => x === 'shader') ? 'shader' : 'fallback');
    installGuard();
  }

  // If the renderer ever throws because of the shader: remove it everywhere, remember that, and try to resume rendering.
  function installGuard() {
    if (cl.guarded) return;
    try {
      const v = G().api.viewer;
      if (!v || !v.scene) return;
      cl.guarded = true;
      if (v.scene.postRender) v.scene.postRender.addEventListener(() => {
        cl.frames++;
        if (cl.frames === CFG.guardFrames && store.light3d.pending) { store.light3d.pending = null; saveSoon(); }
      });
      if (v.scene.renderError) v.scene.renderError.addEventListener((scene, err) => {
        console.warn('[CockpitEnv] render error, removing the 3D light', err);
        detachAll();
        store.light3d.disabled = true; store.light3d.pending = null; cl.error = String(err && err.message ? err.message : err); saveNow();
        toast('3D light caused a render error and was switched off');
        try { setTimeout(() => { v.useDefaultRenderLoop = true; }, 0); } catch (e) { /* ignore */ }
      });
    } catch (e) { /* ignore */ }
  }

  // drive the light toward its target strength (called ~10x per second)
  function lightFrame() {
    try {
      if (!lightingAllowed()) { if (cl.map.size) detachAll(); return; }
      if (!cl.map.size) return;
      cl.cur += (cl.target - cl.cur) * 0.12;
      if (Math.abs(cl.cur - cl.target) < 0.02) cl.cur = cl.target;      // snap the last bit (and to exactly 0 in daylight)
      const sig = [cl.cur.toFixed(3), cl.radius, cl.focus, cl.rgb.join(','), cl.map.size].join('|');
      if (sig === cl.pushed) return;
      cl.pushed = sig;
      cl.map.forEach((rec, model) => pushToModel(model, rec, cl.cur));
    } catch (e) { console.warn('[CockpitEnv] light error', e); }
  }

  /* ------------------------------ 2D effects (CSS variables + overlays) ------------------------------ */
  const state = { key: null, info: null, profile: null, env: null, now: {}, tab: 'light', toastText: '', toastUntil: 0 };
  let styleEl = null, rootEl = null, instrStyle = null;

  function ensureEffects() {
    if (styleEl) return;
    styleEl = document.createElement('style');
    styleEl.id = 'gce-style';
    styleEl.textContent = [
      '#gce-root{position:fixed;left:0;top:0;right:0;bottom:0;pointer-events:none;z-index:' + CFG.overlayZ + ';}',
      '#gce-root>div{position:absolute;pointer-events:none;}',
      '#gce-dim{left:0;top:0;right:0;bottom:0;opacity:var(--gce-dim,0);transition:opacity 2s linear;' +
        'background:linear-gradient(to top,rgba(2,4,12,1) 0%,rgba(2,4,12,.75) 35%,rgba(2,4,12,.25) 60%,rgba(2,4,12,0) 80%);}',
      '#gce-glow{left:0;top:0;right:0;bottom:0;opacity:var(--gce-glow,0);transition:opacity 2s linear;mix-blend-mode:screen;' +
        'background:radial-gradient(ellipse 55% 38% at 50% 100%,rgba(var(--gce-glow-rgb,255,214,160),.85),rgba(var(--gce-glow-rgb,255,214,160),0) 70%),' +
        'radial-gradient(ellipse 30% 45% at 6% 100%,rgba(var(--gce-glow-rgb,255,214,160),.45),rgba(var(--gce-glow-rgb,255,214,160),0) 70%),' +
        'radial-gradient(ellipse 30% 45% at 94% 100%,rgba(var(--gce-glow-rgb,255,214,160),.45),rgba(var(--gce-glow-rgb,255,214,160),0) 70%);}',
      '#gce-tw{left:var(--gce-tw-x,50%);bottom:10%;width:120vw;height:80vh;transform:translateX(-50%);opacity:var(--gce-tw,0);' +
        'transition:opacity 2s linear,left .6s linear;mix-blend-mode:screen;' +
        'background:radial-gradient(ellipse at 50% 85%,rgba(var(--gce-tw-rgb,255,128,40),.9) 0%,rgba(var(--gce-tw-rgb,255,128,40),.35) 35%,rgba(var(--gce-tw-rgb,255,128,40),0) 70%);}',
    ].join('\n');
    document.head.appendChild(styleEl);

    rootEl = document.createElement('div');
    rootEl.id = 'gce-root';
    ['gce-dim', 'gce-glow', 'gce-tw'].forEach((id) => { const d = document.createElement('div'); d.id = id; rootEl.appendChild(d); });
    document.body.appendChild(rootEl);

    instrStyle = document.createElement('style');
    instrStyle.id = 'gce-instruments';
    document.head.appendChild(instrStyle);
  }

  function buildInstrumentCSS() {
    if (!state.profile || !store.enabled) return '';
    const lines = [];
    GROUP_KEYS.forEach((g) => {
      const ok = state.profile.selectors[g].filter((sel) => { try { document.querySelector(sel); return true; } catch (e) { return false; } });
      if (ok.length) lines.push(ok.join(',') + '{filter:brightness(var(--gce-' + g + ',1))!important;transition:filter 1.5s linear;}');
    });
    return lines.join('\n');
  }
  function rebuildInstrumentCSS() { if (instrStyle) instrStyle.textContent = buildInstrumentCSS(); }
  function setVar(name, value) { document.documentElement.style.setProperty(name, String(value)); }

  function update() {
    ensureEffects();
    const prof = state.profile;
    if (!prof) return;
    const env = computeEnv();
    state.env = env;

    if (!store.enabled) {
      GROUP_KEYS.forEach((g) => setVar('--gce-' + g, 1));
      ['--gce-dim', '--gce-glow', '--gce-tw'].forEach((n) => setVar(n, 0));
      if (instrStyle) instrStyle.textContent = '';
      cl.target = 0;
      return;
    }
    if (instrStyle && !instrStyle.textContent) rebuildInstrumentCSS();

    // 3D cockpit light: strength grows as the outside light fades
    const L = prof.light, night = 1 - env.ext;
    cl.target = L.on ? L.intensity * (L.always ? 1 : Math.pow(night, 0.8)) : 0;
    const col = (LIGHT_COLORS[L.preset] || LIGHT_COLORS.warm).rgb.split(',').map((n) => +n / 255);
    cl.rgb = col; cl.radius = L.radius; cl.focus = L.panelFocus;

    // 2D display brightness (night value -> day value)
    GROUP_KEYS.forEach((g) => {
      const b = prof.brightness[g];
      const v = b.night + (b.day - b.night) * env.ext;
      state.now[g] = v;
      setVar('--gce-' + g, v.toFixed(3));
    });
    // 2D screen overlays (all optional)
    const o = prof.overlay;
    setVar('--gce-dim', (o.dim * night).toFixed(3));
    const gc = LIGHT_COLORS[o.glow.preset] || LIGHT_COLORS.warm;
    setVar('--gce-glow-rgb', gc.rgb);
    setVar('--gce-glow', (o.glow.on ? o.glow.intensity * 0.8 * night : 0).toFixed(3));
    setVar('--gce-tw-rgb', env.morning ? '255,165,95' : '255,128,40');
    const facing = clamp(1 - (Math.abs(env.rel) - 60) / 60, 0.25, 1);
    setVar('--gce-tw', (env.tw * o.twilight * 0.6 * facing).toFixed(3));
    setVar('--gce-tw-x', (50 + clamp(env.rel, -90, 90) / 90 * 45).toFixed(1) + '%');
  }

  /* ------------------------------ profile switching ------------------------------ */
  function switchProfile(key, info) {
    state.key = key; state.info = info;
    state.profile = getProfile(key);
    detachAll(); cl.cur = 0; cl.pushed = null;        // new aircraft: its models are found again below
    rebuildInstrumentCSS();
    update();
    scanModels(true);
    toast('Profile loaded: ' + key + (info && info.name ? ' (' + info.name + ')' : ''));
    renderTab();
    saveSoon();
  }

  function checkAircraft() {
    const info = aircraftInfo();
    const key = profileKeyFor(info);
    if (key && key !== state.key) switchProfile(key, info);
  }

  /* ------------------------------ element picker (2D displays) ------------------------------ */
  function cssPath(el) {
    const parts = [];
    let cur = el, depth = 0;
    while (cur && cur.nodeType === 1 && cur !== document.body && cur !== document.documentElement && depth < 7) {
      if (cur.id && /^[A-Za-z][\w-]*$/.test(cur.id)) { parts.unshift('#' + cur.id); break; }
      let part = cur.tagName.toLowerCase();
      const classes = Array.from(cur.classList || []).filter((c) => /^[A-Za-z_-][\w-]*$/.test(c)).slice(0, 2);
      if (classes.length) part += '.' + classes.join('.');
      const parent = cur.parentElement;
      if (parent) {
        const sameTag = Array.from(parent.children).filter((s) => s.tagName === cur.tagName);
        const alike = sameTag.filter((s) => classes.every((c) => s.classList && s.classList.contains(c)));
        if (alike.length > 1) part += ':nth-of-type(' + (sameTag.indexOf(cur) + 1) + ')';
      }
      parts.unshift(part);
      try {
        const sel = parts.join(' > '), found = document.querySelectorAll(sel);
        if (found.length === 1 && found[0] === el) return sel;
      } catch (e) { /* keep walking up */ }
      cur = parent; depth++;
    }
    return parts.length ? parts.join(' > ') : null;
  }

  function assign(el, group) {
    if (!el || el === document.body || el === document.documentElement || (el.closest && (el.closest('#gce-ui') || el.closest('#gce-root')))) { toast('That element can\u2019t be used'); return; }
    const sel = cssPath(el);
    if (!sel || !state.profile) return;
    GROUP_KEYS.forEach((g) => { state.profile.selectors[g] = state.profile.selectors[g].filter((s) => s !== sel); });
    state.profile.selectors[group].push(sel);
    saveSoon(); rebuildInstrumentCSS(); update(); renderTab();
    toast('Added to ' + GROUP_LABEL[group]);
  }

  let hlEl = null;
  function highlight(el) {
    if (!hlEl) {
      hlEl = document.createElement('div');
      Object.assign(hlEl.style, { position: 'fixed', zIndex: 2147483646, pointerEvents: 'none', border: '2px solid #4aa8ff', background: 'rgba(60,160,255,0.18)', display: 'none' });
      document.body.appendChild(hlEl);
    }
    if (!el) { hlEl.style.display = 'none'; return; }
    const r = el.getBoundingClientRect();
    Object.assign(hlEl.style, { display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
  }

  let picking = null;
  function startPick(group) {
    stopPick();
    let cur = null; const stack = [];
    const inUI = (t) => t && t.closest && (t.closest('#gce-ui') || t.closest('#gce-root'));
    const mm = (e) => { const t = document.elementFromPoint(e.clientX, e.clientY); if (!t || inUI(t) || t === hlEl) return; cur = t; stack.length = 0; highlight(cur); };
    const click = (e) => { if (inUI(e.target)) return; e.preventDefault(); e.stopPropagation(); const target = cur || e.target; stopPick(); assign(target, group); };
    const key = (e) => {
      if (e.key === 'Escape') { stopPick(); toast('Pick cancelled'); return; }
      if (e.key === 'ArrowUp' && cur && cur.parentElement && cur.parentElement !== document.body) { stack.push(cur); cur = cur.parentElement; highlight(cur); e.preventDefault(); e.stopPropagation(); }
      else if (e.key === 'ArrowDown' && stack.length) { cur = stack.pop(); highlight(cur); e.preventDefault(); e.stopPropagation(); }
    };
    document.addEventListener('mousemove', mm, true);
    document.addEventListener('click', click, true);
    document.addEventListener('keydown', key, true);
    picking = { mm: mm, click: click, key: key };
    toast('Click a display to add it to ' + GROUP_LABEL[group] + '. \u2191/\u2193 = parent/child, Esc = cancel', 8000);
  }
  function stopPick() {
    if (!picking) return;
    document.removeEventListener('mousemove', picking.mm, true);
    document.removeEventListener('click', picking.click, true);
    document.removeEventListener('keydown', picking.key, true);
    picking = null; highlight(null);
  }

  function scanCandidates() {
    const re = /instrument|gauge|pfd|(^|[^a-z])nd([^a-z]|$)|mfd|eicas|ecam|display|screen|hud|altimeter|airspeed|attitude|panel/i;
    const out = [], all = document.querySelectorAll('body *');
    for (let i = 0; i < all.length && out.length < 18; i++) {
      const el = all[i];
      if (el.closest && (el.closest('#gce-ui') || el.closest('#gce-root'))) continue;
      const cls = typeof el.className === 'string' ? el.className : '';
      if (!re.test((el.id || '') + ' ' + cls)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 60 || r.height < 40) continue;
      if (r.width > window.innerWidth * 0.9 && r.height > window.innerHeight * 0.9) continue;
      out.push({ el: el, label: el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (cls ? '.' + cls.trim().split(/\s+/).slice(0, 2).join('.') : '') + ' (' + Math.round(r.width) + '\u00D7' + Math.round(r.height) + ')' });
    }
    return out;
  }

  /* ------------------------------ UI ------------------------------ */
  function h(tag, attrs) {
    const e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach((k) => {
      const v = attrs[k];
      if (k === 'style') Object.assign(e.style, v);
      else if (k === 'text') e.textContent = v;
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
      else e[k] = v;
    });
    for (let i = 2; i < arguments.length; i++) {
      const kids = Array.isArray(arguments[i]) ? arguments[i] : [arguments[i]];
      kids.forEach((c) => { if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c))); });
    }
    return e;
  }

  const INPUT_STYLE = { font: 'inherit', color: '#e9eff4', background: '#26313a', border: '1px solid #46545f', borderRadius: '5px', padding: '5px 7px', minWidth: '0' };
  const BTN_STYLE = { padding: '5px 9px', font: 'inherit', color: '#e9eff4', cursor: 'pointer', background: '#2a3640', border: '1px solid #46545f', borderRadius: '5px' };
  const mkBtn = (text, onclick, extra) => h('button', { text: text, onclick: onclick, style: Object.assign({}, BTN_STYLE, extra || {}) });
  const rowStyle = { display: 'flex', alignItems: 'center', gap: '6px', marginTop: '4px' };
  const noteStyle = { marginTop: '8px', fontSize: '10px', opacity: '0.6' };

  function slider(min, max, step, value, fmt, onChange) {
    const out = h('span', { text: fmt(value), style: { width: '38px', textAlign: 'right', fontSize: '11px' } });
    const inp = h('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(value), style: { flex: '1', minWidth: '0' } });
    inp.addEventListener('input', () => { const v = parseFloat(inp.value); out.textContent = fmt(v); onChange(v); });
    return { inp: inp, out: out };
  }

  let box, head, arrow, statusEl, statusEl2, statusEl3, tabBar, tabBody, modeSel, customRow, enableBtn, toastEl;
  let nowEls = {};

  function toast(text, ms) { state.toastText = text; state.toastUntil = Date.now() + (ms || 4000); if (toastEl) { toastEl.textContent = text; toastEl.classList.add('show'); } }
  function touch() { if (state.profile) state.profile.preset = 'custom'; saveSoon(); update(); }
  function changed() { saveSoon(); update(); }

  function applyBrightPreset(name) {
    const p = BRIGHT_PRESETS[name], prof = state.profile;
    if (!p || !prof) return;
    GROUP_KEYS.forEach((g) => { prof.brightness[g].day = p.day[g]; prof.brightness[g].night = p.night[g]; });
    prof.preset = name; saveSoon(); update(); renderTab();
  }

  function lightInfo() {
    if (store.light3d.disabled) return '3D light: OFF (disabled after a render error)';
    if (!CS()) return '3D light: Cesium not found';
    if (!cl.models) return '3D light: no aircraft model found yet';
    if (cl.method === 'shader') return '3D light: shader on ' + cl.models + ' model' + (cl.models > 1 ? 's' : '');
    if (cl.method === 'fallback') return '3D light: basic mode (old Cesium) on ' + cl.models + ' model' + (cl.models > 1 ? 's' : '');
    return '3D light: standing by (' + cl.models + ' model' + (cl.models > 1 ? 's' : '') + ')';
  }

  function tabLight() {
    const prof = state.profile, L = prof.light, wrap = h('div');
    const on = h('input', { type: 'checkbox', checked: L.on });
    on.addEventListener('change', () => { L.on = on.checked; changed(); if (L.on) scanModels(true); });
    const always = h('input', { type: 'checkbox', checked: L.always });
    always.addEventListener('change', () => { L.always = always.checked; changed(); });
    wrap.append(
      h('div', { style: rowStyle }, on, h('span', { text: 'Cockpit light (3D)', style: { fontWeight: '600' } })),
      h('div', { style: rowStyle }, always, h('span', { text: 'Always on (also in daylight)' })));

    if (store.light3d.disabled) {
      wrap.append(h('div', { style: { marginTop: '6px', color: '#ffb4a8' }, text: 'The 3D light was switched off because the renderer reported an error' + (cl.error ? ': ' + cl.error : '') + '.' }),
        mkBtn('Try enabling it again', () => { store.light3d.disabled = false; store.light3d.pending = null; cl.error = null; saveNow(); scanModels(true); renderTab(); }, { marginTop: '4px' }));
    }

    const presetRow = h('div', { style: { display: 'flex', gap: '4px', marginTop: '6px', flexWrap: 'wrap' } },
      Object.keys(LIGHT_PRESETS).map((k) => mkBtn(LIGHT_PRESETS[k].label, () => {
        Object.assign(L, { preset: LIGHT_PRESETS[k].preset, intensity: LIGHT_PRESETS[k].intensity, radius: LIGHT_PRESETS[k].radius, panelFocus: LIGHT_PRESETS[k].panelFocus, on: true });
        changed(); renderTab();
      }, { padding: '3px 6px', fontSize: '11px' })));
    wrap.append(presetRow);

    const colSel = h('select', { style: Object.assign({}, INPUT_STYLE, { flex: '1' }) }, Object.keys(LIGHT_COLORS).map((k) => h('option', { value: k, text: LIGHT_COLORS[k].label })));
    colSel.value = L.preset;
    colSel.addEventListener('change', () => { L.preset = colSel.value; changed(); });
    wrap.append(h('div', { style: rowStyle }, h('span', { text: 'Colour', style: { width: '66px', opacity: '0.7' } }), colSel));
    const addSlider = (label, min, max, step, val, fmt, set) => {
      const s = slider(min, max, step, val, fmt, (v) => { set(v); changed(); });
      wrap.append(h('div', { style: rowStyle }, h('span', { text: label, style: { width: '66px', opacity: '0.7' } }), s.inp, s.out));
    };
    addSlider('Intensity', 0, 4, 0.1, L.intensity, (v) => v.toFixed(1), (v) => { L.intensity = v; });
    addSlider('Radius', 1, 15, 0.5, L.radius, (v) => v.toFixed(1) + ' m', (v) => { L.radius = v; });
    addSlider('Panel focus', 0, 1, 0.05, L.panelFocus, (v) => v.toFixed(2), (v) => { L.panelFocus = v; });

    wrap.append(h('div', { style: { marginTop: '8px', fontSize: '11px', color: cl.method === 'none' ? '#ffd24a' : '#9be29b' }, text: lightInfo() }),
      mkBtn('Rescan aircraft models', () => { scanModels(true); renderTab(); toast(lightInfo()); }, { marginTop: '4px' }));
    wrap.append(h('div', { style: noteStyle,
      text: 'Adds light to the cockpit model itself, like a lamp at your eye: surfaces within the radius glow in their own texture colours. Strength rises automatically as the sun sets; use Mode \u2192 Night (above) to test it in daylight. Panel focus favours the lower half of your view.' }));
    return wrap;
  }

  function tabDisplays() {
    const prof = state.profile, wrap = h('div');
    const sel = h('select', { style: Object.assign({}, INPUT_STYLE, { flex: '1' }) },
      Object.keys(BRIGHT_PRESETS).map((k) => h('option', { value: k, text: BRIGHT_PRESETS[k].label })),
      prof.preset === 'custom' ? h('option', { value: 'custom', text: 'Custom' }) : null);
    sel.value = prof.preset;
    sel.addEventListener('change', () => { if (sel.value !== 'custom') applyBrightPreset(sel.value); });
    wrap.append(h('div', { style: rowStyle }, h('span', { text: 'Preset', style: { width: '52px', opacity: '0.7' } }), sel));
    wrap.append(h('div', { style: { display: 'flex', gap: '6px', marginTop: '8px', fontSize: '10px', opacity: '0.6' } },
      h('span', { text: '', style: { width: '58px' } }), h('span', { text: 'DAY', style: { flex: '1', textAlign: 'center' } }),
      h('span', { text: 'NIGHT', style: { flex: '1', textAlign: 'center' } }), h('span', { text: 'now', style: { width: '30px', textAlign: 'right' } })));
    nowEls = {};
    GROUP_KEYS.forEach((g) => {
      const b = prof.brightness[g];
      const d = slider(0.2, 1.6, 0.05, b.day, (v) => v.toFixed(2), (v) => { b.day = v; touch(); });
      const n = slider(0.05, 1.6, 0.05, b.night, (v) => v.toFixed(2), (v) => { b.night = v; touch(); });
      nowEls[g] = h('span', { text: (state.now[g] != null ? state.now[g] : 1).toFixed(2), style: { width: '30px', textAlign: 'right', fontSize: '11px', color: '#9be29b' } });
      wrap.append(h('div', { style: rowStyle }, h('span', { text: GROUP_LABEL[g], style: { width: '58px', fontSize: '11px' } }),
        h('div', { style: { flex: '1', display: 'flex', alignItems: 'center', minWidth: '0' } }, d.inp),
        h('div', { style: { flex: '1', display: 'flex', alignItems: 'center', minWidth: '0' } }, n.inp), nowEls[g]));
    });
    wrap.append(h('div', { style: noteStyle,
      text: 'These sliders only affect the flat on-screen instruments (e.g. the attitude indicator panel), and only the ones assigned in the Pick tab. Default is NOT dimmed at night. They do not light the 3D cockpit: use the Cockpit light tab for that.' }));
    return wrap;
  }

  function tabPick() {
    const prof = state.profile, wrap = h('div');
    GROUP_KEYS.forEach((g) => {
      wrap.append(h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '6px' } }, h('b', { text: GROUP_LABEL[g] }), mkBtn('Pick\u2026', () => startPick(g))));
      const list = prof.selectors[g];
      if (!list.length) wrap.append(h('div', { text: 'none', style: { opacity: '0.5', fontSize: '11px' } }));
      list.forEach((sel) => {
        let count = 0; try { count = document.querySelectorAll(sel).length; } catch (e) { count = 0; }
        wrap.append(h('div', { style: { display: 'flex', alignItems: 'center', gap: '4px', fontSize: '10px' } },
          h('span', { text: sel, title: sel, style: { flex: '1', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', opacity: count ? 1 : 0.5 } }),
          h('span', { text: count ? count + ' el.' : 'no match', style: { opacity: '0.6' } }),
          mkBtn('\u00D7', () => { prof.selectors[g] = prof.selectors[g].filter((s) => s !== sel); saveSoon(); rebuildInstrumentCSS(); renderTab(); }, { padding: '0 6px' })));
      });
    });
    const results = h('div', { style: { marginTop: '6px' } });
    wrap.append(h('div', { style: { marginTop: '10px' } }, mkBtn('Scan for displays', () => {
      results.replaceChildren();
      const found = scanCandidates();
      if (!found.length) results.append(h('div', { text: 'No likely display elements found. Use Pick\u2026 and click one.', style: { fontSize: '11px', opacity: '0.7' } }));
      found.forEach((f) => {
        const row = h('div', { style: { marginTop: '3px', fontSize: '10px' } },
          h('div', { text: f.label, style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }),
          h('div', { style: { display: 'flex', gap: '3px' } }, GROUP_KEYS.map((g) => mkBtn(GROUP_SHORT[g], () => assign(f.el, g), { padding: '0 5px', fontSize: '10px' }))));
        row.addEventListener('mouseenter', () => highlight(f.el));
        row.addEventListener('mouseleave', () => highlight(null));
        results.append(row);
      });
    })), results);
    return wrap;
  }

  function tabOverlay() {
    const prof = state.profile, o = prof.overlay, wrap = h('div');
    const on = h('input', { type: 'checkbox', checked: o.glow.on });
    on.addEventListener('change', () => { o.glow.on = on.checked; changed(); });
    wrap.append(h('div', { style: rowStyle }, on, h('span', { text: 'Screen glow at night (fake light)' })));
    const colSel = h('select', { style: Object.assign({}, INPUT_STYLE, { flex: '1' }) }, Object.keys(LIGHT_COLORS).map((k) => h('option', { value: k, text: LIGHT_COLORS[k].label })));
    colSel.value = o.glow.preset;
    colSel.addEventListener('change', () => { o.glow.preset = colSel.value; changed(); });
    wrap.append(h('div', { style: rowStyle }, h('span', { text: 'Colour', style: { width: '72px', opacity: '0.7' } }), colSel));
    const addSlider = (label, min, max, step, val, set) => {
      const s = slider(min, max, step, val, (v) => v.toFixed(2), (v) => { set(v); changed(); });
      wrap.append(h('div', { style: rowStyle }, h('span', { text: label, style: { width: '72px', opacity: '0.7' } }), s.inp, s.out));
    };
    addSlider('Glow', 0, 1, 0.05, o.glow.intensity, (v) => { o.glow.intensity = v; });
    addSlider('Night darken', 0, 0.8, 0.05, o.dim, (v) => { o.dim = v; });
    addSlider('Sunrise tint', 0, 1, 0.05, o.twilight, (v) => { o.twilight = v; });
    wrap.append(h('div', { style: noteStyle,
      text: 'Optional flat screen effects. "Night darken" makes the lower screen DARKER (default 0). The glow lifts shadows across the bottom of the screen as a stand-in if the 3D light is unavailable.' }));
    return wrap;
  }

  function tabProfile() {
    const wrap = h('div');
    wrap.append(h('div', { text: 'Aircraft: ' + (state.info && state.info.name ? state.info.name : 'not detected'), style: { marginTop: '6px' } }));
    wrap.append(h('div', { text: 'Profile: ' + (state.key || '\u2014'), style: { opacity: '0.8' } }));
    wrap.append(h('div', { text: 'Each aircraft keeps its own light, display and instrument settings. Switching aircraft loads its profile automatically.', style: { fontSize: '10px', opacity: '0.6', marginTop: '4px' } }));
    wrap.append(h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '8px' } },
      mkBtn('Save as default for new aircraft', () => { const t = clone(state.profile); delete t.selectors; store.template = t; saveNow(); toast('Saved as default for new aircraft'); }),
      mkBtn('Reset this aircraft', () => { delete store.profiles[state.key]; const k = state.key; state.key = null; saveNow(); switchProfile(k, state.info); }),
      mkBtn('Export', () => {
        const text = JSON.stringify({ key: state.key, profile: state.profile }, null, 1);
        console.log('[CockpitEnv] profile export\n' + text);
        try { navigator.clipboard.writeText(text); toast('Profile copied to clipboard'); } catch (e) { toast('Printed to the console'); }
      }),
      mkBtn('Import\u2026', () => {
        const text = window.prompt('Paste an exported profile (JSON):');
        if (!text) return;
        try {
          const j = JSON.parse(text), src = j.profile || j;
          store.profiles[state.key] = sanitizeProfile(deepMerge(baseProfile(), src));
          state.profile = store.profiles[state.key]; saveNow(); rebuildInstrumentCSS(); update(); renderTab(); toast('Profile imported');
        } catch (e) { toast('Import failed: not valid JSON'); }
      }),
      mkBtn('Print 3D debug info', () => { console.log('[CockpitEnv] 3D light', { method: cl.method, models: cl.models, strength: cl.cur, error: cl.error, disabled: store.light3d.disabled, cesium: !!CS(), customShader: !!(CS() && CS().CustomShader) }); toast('Printed to the console'); })));
    return wrap;
  }

  const TABS = [['light', 'Light', tabLight], ['disp', 'Displays', tabDisplays], ['pick', 'Pick', tabPick], ['over', 'Overlay', tabOverlay], ['prof', 'Profile', tabProfile]];


  function renderTab() {
    if (!tabBody || !state.profile) return;
    tabBar.replaceChildren();
    TABS.forEach((t) => {
      const b = h('button', { type: 'button', className: 'gce-tab' + (state.tab === t[0] ? ' on' : ''), text: t[1] });
      b.addEventListener('click', () => {
        state.tab = t[0]; store.ui.tab = t[0]; saveSoon(); renderTab();
      });
      tabBar.append(b);
    });
    tabBody.replaceChildren();
    const t = TABS.find((x) => x[0] === state.tab) || TABS[0];
    tabBody.append(t[2]());
  }

  let uiRoot, launcher, phaseEl, daylightEl, sunReadout, sunMarker, daylightFill, lightStatusEl;
  let panelOpen = false;

  function placeBox(x, y) {
    const w = box.offsetWidth || 430, hh = box.offsetHeight || 520;
    const nx = clamp(x, 4, Math.max(4, window.innerWidth - w - 4));
    const ny = clamp(y, 4, Math.max(4, window.innerHeight - hh - 4));
    Object.assign(box.style, { left: nx + 'px', top: ny + 'px', right: 'auto', bottom: 'auto' });
    store.ui.pos = { x: nx, y: ny };
  }

  function applyPos() {
    const p = store.ui.pos;
    if (p && isFinite(p.x) && isFinite(p.y)) placeBox(p.x, p.y);
    else Object.assign(box.style, { left: 'auto', right: '14px', top: '64px', bottom: 'auto' });
  }

  function setPanel(open) {
    panelOpen = !!open;
    if (!box || !launcher) return;
    box.classList.toggle('open', panelOpen);
    launcher.classList.toggle('on', panelOpen);
    launcher.setAttribute('aria-expanded', String(panelOpen));
    if (panelOpen) {
      renderTab();
      refreshUI();
      const r = box.getBoundingClientRect();
      if (r.right > innerWidth - 4 || r.bottom > innerHeight - 4) {
        placeBox(Math.min(r.left, innerWidth - r.width - 4), Math.min(r.top, innerHeight - r.height - 4));
      }
    }
  }

  function buildUI() {
    const css = `
      #gce-ui{position:fixed;inset:0;z-index:2147483000;pointer-events:none;color:#e8eef4;font:13px/1.4 "Bahnschrift","DIN Alternate","Segoe UI",system-ui,sans-serif;font-variant-numeric:tabular-nums}
      #gce-ui *{box-sizing:border-box}
      #gce-ui button,#gce-ui input,#gce-ui select{font:inherit}
      #gce-ui button{color:inherit}
      #gce-ui .gce-launcher{position:fixed;left:14px;bottom:84px;width:42px;height:42px;border-radius:50%;border:1px solid #46535e;background:#202a33;color:#ffb347;display:grid;place-items:center;cursor:pointer;pointer-events:auto;box-shadow:0 5px 18px #0008;font-size:20px;transition:.18s}
      #gce-ui .gce-launcher:hover{border-color:#ffb347;transform:translateY(-1px)}
      #gce-ui .gce-launcher.on{background:#ffb347;color:#20170b;border-color:#ffb347}
      #gce-ui .gce-panel{position:fixed;right:14px;top:64px;width:430px;max-width:calc(100vw - 16px);max-height:calc(100vh - 24px);display:none;flex-direction:column;overflow:hidden;pointer-events:auto;background:#1c242b;border:1px solid #3b4853;border-radius:12px;box-shadow:0 18px 55px #0009;color:#e9eff4}
      #gce-ui .gce-panel.open{display:flex}
      #gce-ui .gce-header{display:flex;align-items:center;gap:12px;padding:14px 14px 11px;cursor:grab;user-select:none;border-bottom:1px solid #35424c}
      #gce-ui .gce-header:active{cursor:grabbing}
      #gce-ui .gce-mark{width:34px;height:34px;border-radius:8px;display:grid;place-items:center;background:#2b3741;color:#ffb347;font-size:18px;flex:none}
      #gce-ui .gce-title{font-size:15px;font-weight:650;letter-spacing:.15px;line-height:1.2}
      #gce-ui .gce-subtitle{margin-top:3px;font-size:11px;color:#9eacb8;max-width:290px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      #gce-ui .gce-close{margin-left:auto;width:30px;height:30px;border:0;border-radius:6px;background:transparent;color:#9eacb8;cursor:pointer;font-size:20px}
      #gce-ui .gce-close:hover{background:#303c46;color:#fff}
      #gce-ui .gce-sky{padding:12px 15px 13px;border-bottom:1px solid #35424c;background:linear-gradient(135deg,#222d36,#1b242c)}
      #gce-ui .gce-skyrow{display:flex;align-items:center;gap:10px}
      #gce-ui .gce-phase{font-size:15px;font-weight:650}
      #gce-ui .gce-muted{font-size:11px;color:#9eacb8}
      #gce-ui .gce-daylight{margin-left:auto;text-align:right;font-size:18px;font-weight:650;color:#74d4ff}
      #gce-ui .gce-daylight small{display:block;font-size:10px;font-weight:500;color:#9eacb8}
      #gce-ui .gce-scale{height:8px;position:relative;margin:15px 5px 18px;border-radius:10px;background:linear-gradient(90deg,#121b38 0%,#34356d 25%,#a24c54 42%,#ffb15c 52%,#ffe4a8 62%,#8bc9ed 100%)}
      #gce-ui .gce-scale:after{content:"";position:absolute;inset:0;border-radius:inherit;background:linear-gradient(90deg,transparent,#fff2)}
      #gce-ui .gce-marker{position:absolute;top:-5px;width:3px;height:18px;border-radius:2px;background:#fff;box-shadow:0 0 0 1px #111,0 0 8px #fff;transform:translateX(-1px);z-index:1}
      #gce-ui .gce-scale-labels{display:flex;justify-content:space-between;margin-top:-10px;color:#81909c;font-size:10px}
      #gce-ui .gce-readouts{display:flex;gap:20px;margin-top:8px;font-size:11px;color:#9eacb8}
      #gce-ui .gce-readouts b{color:#e9eff4;font-weight:600;margin-left:4px}
      #gce-ui .gce-controls{display:flex;gap:8px;padding:11px 14px;border-bottom:1px solid #35424c}
      #gce-ui .gce-controls button,#gce-ui .gce-controls select{min-width:0}
      #gce-ui .gce-enable{flex:1;padding:7px 10px;border:1px solid #4a5965;border-radius:6px;background:#2a3640;color:#dfe8ef;cursor:pointer;font-weight:600}
      #gce-ui .gce-enable.enabled{background:#3a3325;border-color:#a66e25;color:#ffd18b}
      #gce-ui .gce-select{flex:1.5;padding:7px 9px;border:1px solid #46545f;border-radius:6px;background:#26313a;color:#e9eff4;outline:none}
      #gce-ui .gce-custom{display:flex;align-items:center;gap:9px;padding:0 14px 10px;border-bottom:1px solid #35424c}
      #gce-ui .gce-custom label{font-size:11px;color:#9eacb8;white-space:nowrap}
      #gce-ui .gce-custom input{flex:1;min-width:0}
      #gce-ui .gce-tabs{display:flex;padding:0 8px;border-bottom:1px solid #35424c;background:#202a32}
      #gce-ui .gce-tab{flex:1;padding:10px 4px 9px;border:0;border-bottom:2px solid transparent;background:transparent;color:#91a0ad;cursor:pointer;font-size:12px;font-weight:550}
      #gce-ui .gce-tab:hover{color:#fff}
      #gce-ui .gce-tab.on{color:#fff;border-bottom-color:#ffb347}
      #gce-ui .gce-body{padding:5px 14px 13px;overflow:auto;min-height:80px;scrollbar-color:#46545f #202a32;scrollbar-width:thin}
      #gce-ui .gce-footer{display:flex;align-items:center;gap:8px;padding:8px 14px;border-top:1px solid #35424c;color:#8998a4;font-size:10px}
      #gce-ui .gce-footer .gce-light-status{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1}
      #gce-ui .gce-toast{display:none;color:#74d4ff;font-size:11px;margin-left:auto}
      #gce-ui .gce-toast.show{display:block}
      #gce-ui .gce-panel button:not(.gce-tab):not(.gce-close){border-radius:5px}
      #gce-ui .gce-panel button:not(.gce-tab):not(.gce-close):hover{filter:brightness(1.13)}
      #gce-ui .gce-panel input[type=range]{accent-color:#ffb347;cursor:pointer}
      #gce-ui .gce-panel input[type=checkbox]{accent-color:#ffb347}
      #gce-ui .gce-panel input[type=number],#gce-ui .gce-panel select{color:#e9eff4;background:#26313a;border:1px solid #46545f;border-radius:5px;padding:5px 7px}
      #gce-ui .gce-panel button{transition:background .15s,border-color .15s,color .15s}
      @media(max-width:520px){#gce-ui .gce-panel{right:8px;top:8px;max-width:calc(100vw - 16px);max-height:calc(100vh - 16px)}#gce-ui .gce-tab{font-size:11px;padding-left:1px;padding-right:1px}}
    `;
    uiRoot = h('div', { id: 'gce-ui' });
    uiRoot.append(h('style', null, css));

    launcher = h('button', { className: 'gce-launcher', type: 'button', title: 'Cockpit Environment (Alt+C)', 'aria-label': 'Open Cockpit Environment', 'aria-expanded': 'false', text: '◉' });
    launcher.addEventListener('click', () => setPanel(!panelOpen));

    head = h('div', { className: 'gce-header' });
    const close = h('button', { className: 'gce-close', type: 'button', text: '×', title: 'Close panel' });
    close.addEventListener('click', (e) => { e.stopPropagation(); setPanel(false); });
    head.append(
      h('div', { className: 'gce-mark', text: '✦' }),
      h('div', null,
        h('div', { className: 'gce-title', text: 'Cockpit Environment' }),
        h('div', { className: 'gce-subtitle', text: 'Waiting for aircraft…' })
      ),
      close
    );
    const subtitle = head.querySelector('.gce-subtitle');

    phaseEl = h('div', { className: 'gce-phase', text: 'Waiting for GeoFS…' });
    const phaseSub = h('div', { className: 'gce-muted', text: 'Automatic cockpit environment' });
    daylightEl = h('div', { className: 'gce-daylight' }, '—', h('small', null, 'DAYLIGHT'));
    sunReadout = h('div', { className: 'gce-readouts' },
      h('span', null, 'Sun elevation', h('b', { text: '—' })),
      h('span', null, 'Sun bearing', h('b', { text: '—' })));
    const scale = h('div', { className: 'gce-scale' });
    sunMarker = h('i', { className: 'gce-marker' });
    scale.append(sunMarker);
    daylightFill = daylightEl.firstChild;
    const sky = h('div', { className: 'gce-sky' },
      h('div', { className: 'gce-skyrow' }, h('div', null, phaseEl, phaseSub), daylightEl),
      scale,
      h('div', { className: 'gce-scale-labels' }, h('span', null, 'NIGHT'), h('span', null, 'TWILIGHT'), h('span', null, 'DAY')),
      sunReadout);

    statusEl = phaseEl;
    statusEl2 = phaseSub;
    statusEl3 = h('span');
    toastEl = h('div', { className: 'gce-toast' });

    enableBtn = h('button', { className: 'gce-enable', type: 'button', text: '' });
    enableBtn.addEventListener('click', () => {
      store.enabled = !store.enabled;
      saveSoon();
      if (store.enabled) { rebuildInstrumentCSS(); scanModels(true); }
      update(); refreshUI();
    });

    modeSel = h('select', { className: 'gce-select' },
      Object.keys(MODES).map((k) => h('option', { value: k, text: MODES[k].label })));
    modeSel.value = store.mode;
    modeSel.addEventListener('change', () => { store.mode = modeSel.value; saveSoon(); update(); refreshUI(); });

    const cs = slider(-25, 40, 1, store.customEl, (v) => (v >= 0 ? '+' : '') + v + '°', (v) => {
      store.customEl = v; saveSoon(); update(); refreshUI();
    });
    const customLabel = h('label', { text: 'SUN ELEVATION' });
    customRow = h('div', { className: 'gce-custom' }, customLabel, cs.inp, cs.out);

    tabBar = h('div', { className: 'gce-tabs' });
    tabBody = h('div', { className: 'gce-body' });
    const footer = h('div', { className: 'gce-footer' },
      h('span', { className: 'gce-light-status', text: '' }),
      h('span', null, 'ALT + C'));
    lightStatusEl = footer.querySelector('.gce-light-status');

    box = h('div', { className: 'gce-panel' }, head, sky,
      h('div', { className: 'gce-controls' }, enableBtn, modeSel),
      customRow, tabBar, tabBody, footer, toastEl);
    uiRoot.append(launcher, box);
    document.body.appendChild(uiRoot);

    // Keep panel interactions from reaching GeoFS controls.
    ['mousedown', 'mouseup', 'click', 'dblclick', 'wheel', 'contextmenu', 'touchstart', 'touchmove', 'touchend', 'pointerdown', 'pointerup', 'keydown', 'keyup', 'keypress']
      .forEach((t) => uiRoot.addEventListener(t, (e) => e.stopPropagation()));

    // Drag the dashboard by its header. Buttons in the header remain clickable.
    let drag = null;
    head.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || (e.target.closest && e.target.closest('button'))) return;
      const r = box.getBoundingClientRect();
      drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: r.left, oy: r.top, moved: false };
      try { head.setPointerCapture(e.pointerId); } catch (err) {}
    });
    head.addEventListener('pointermove', (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return;
      drag.moved = true; placeBox(drag.ox + dx, drag.oy + dy);
    });
    const endDrag = (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      if (drag.moved) saveSoon();
      drag = null;
      try { head.releasePointerCapture(e.pointerId); } catch (err) {}
    };
    head.addEventListener('pointerup', endDrag);
    head.addEventListener('pointercancel', endDrag);

    applyPos();
    window.addEventListener('resize', () => {
      if (store.ui.pos) placeBox(store.ui.pos.x, store.ui.pos.y);
    });
    window.addEventListener('keydown', (e) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyC') {
        e.preventDefault(); e.stopPropagation(); setPanel(!panelOpen);
      }
    }, true);

    state.tab = TABS.some((t) => t[0] === store.ui.tab) ? store.ui.tab : 'light';
    renderTab();
    refreshUI();

    // Save the subtitle node for live aircraft-name updates.
    uiRoot._subtitle = subtitle;
    uiRoot._phaseSub = phaseSub;
    uiRoot._sunReadout = sunReadout;
  }

  function refreshUI() {
    if (!box || !state.profile) return;
    enableBtn.textContent = store.enabled ? 'EFFECTS  ON' : 'EFFECTS  OFF';
    enableBtn.classList.toggle('enabled', !!store.enabled);
    modeSel.value = store.mode;
    customRow.style.display = store.mode === 'custom' ? 'flex' : 'none';

    const env = state.env || computeEnv();
    const phase = env ? env.phase : 'Waiting for GeoFS…';
    phaseEl.textContent = phase;
    uiRoot._phaseSub.textContent = (store.mode === 'auto' ? 'Following the simulator sun position' : 'Manual lighting preview');
    daylightEl.firstChild.textContent = Math.round((env ? env.ext : 1) * 100) + '%';
    sunMarker.style.left = (clamp(((env ? env.el : 0) + 18) / 36, 0, 1) * 100) + '%';
    const readouts = sunReadout.querySelectorAll('b');
    if (readouts[0]) readouts[0].textContent = (env.el >= 0 ? '+' : '−') + Math.abs(env.el).toFixed(1) + '°';
    if (readouts[1]) readouts[1].textContent = Math.round(env.az) + '°';
    uiRoot._subtitle.textContent = (state.info && state.info.name ? state.info.name : 'No aircraft detected') + '  ·  ' + (state.key || 'No profile');
    lightStatusEl.textContent = lightInfo() + (cl.map.size ? ' · level ' + cl.cur.toFixed(2) : '');
    lightStatusEl.style.color = cl.method === 'none' ? '#e5b45e' : '#9be2b0';
    if (state.toastUntil && Date.now() > state.toastUntil) {
      state.toastUntil = 0;
      toastEl.classList.remove('show');
    }
    GROUP_KEYS.forEach((g) => {
      if (nowEls[g] && state.now[g] != null) nowEls[g].textContent = state.now[g].toFixed(2);
    });
  }

  /* ------------------------------ boot ------------------------------ */
  function tick() {
    try { checkAircraft(); update(); scanModels(false); refreshUI(); }
    catch (e) { console.warn('[CockpitEnv] tick error', e); }
  }

  function start() {
    // a previous session attached the light and never rendered enough good frames: assume it crashed the renderer
    if (store.light3d.pending) {
      store.light3d.disabled = true; store.light3d.pending = null; saveNow();
      console.warn('[CockpitEnv] 3D light disabled: the last session did not finish rendering after it was attached');
    }
    ensureEffects();
    buildUI();
    state.key = 'default'; state.profile = getProfile('default');
    rebuildInstrumentCSS();
    renderTab();
    if (store.light3d.disabled) toast('3D light is off (the last session may have crashed). Enable it again on the Light tab.', 10000);
    tick();
    setInterval(tick, CFG.tickMs);
    setInterval(lightFrame, CFG.lightMs);
  }

  // test hooks (harmless in normal use)
  window.__gceDebug = { store: store, state: state, cl: cl, FRAG: FRAG, sunPosition: sunPosition, profileKeyFor: profileKeyFor, computeEnv: computeEnv, update: update,
    cssPath: cssPath, buildInstrumentCSS: buildInstrumentCSS, getProfile: getProfile, findModels: findModels, scanModels: scanModels, lightFrame: lightFrame, detachAll: detachAll };

  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start);
})();
