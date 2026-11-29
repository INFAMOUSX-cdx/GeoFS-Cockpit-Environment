# GeoFS Cockpit Environment

A Tampermonkey userscript that makes the [GeoFS](https://www.geo-fs.com/) cockpit usable and believable at night. It adds a **real 3D cockpit light** to the aircraft model, switches it on and off automatically from the sun's position, and keeps a separate set of preferences for each aircraft.

> **Unofficial.** Not affiliated with or endorsed by GeoFS. GeoFS's rendering code is not documented, so this script relies on assumptions about it (see [Known limitations](#known-limitations)). A GeoFS update can break it.

<!-- Add a screenshot or GIF here: night cockpit with the light off vs on -->

## Why

By default the GeoFS cockpit goes almost black at night. This script puts a light inside it, like a dome light or red night-vision lamp, so you can see the panels, gauges and seats, and it fades in and out with the real sun position at your aircraft.

## Features

- **Real 3D cockpit light.** A light is added to the aircraft's own 3D model through Cesium's `CustomShader`. Every surface within a chosen radius of your eye glows in its own texture colours, tinted by the light colour. This is not a screen overlay.
- **Light controls.** Seven colours (white, warm white, cool white, amber, red night-vision, green, blue), intensity, radius (1 to 15 m) and "panel focus" (favours the lower half of your view). Three quick presets: *Dome light*, *See everything* and *Red panel*.
- **Automatic day/night.** The sun's elevation at your aircraft is computed from the sim clock (NOAA solar-position algorithm), and the light fades in and out smoothly. Overcast skies reduce the outside brightness a little. A Mode selector forces Day, Golden hour, Sunrise/sunset, Dusk, Night or a custom sun angle, which is also the easy way to test in daylight.
- **Per-aircraft profiles.** Settings are stored per aircraft and load automatically when you change aircraft. Families recognised out of the box: A350, B777, A320 family, B737, B747, B787, A380, A330, Cessna 172 and fighters. Any other aircraft gets its own profile by name.
- **Optional 2D display brightness.** Day and night brightness for the flat on-screen instruments in four groups (PFD, ND, MFD/EICAS, Other). **Not dimmed by default.** You assign elements to groups with a built-in Scan / Pick tool.
- **Optional screen effects.** A sunrise/sunset tint on the side of the view where the sun is, plus optional "screen glow" and "night darken" overlays. Glow and darken are off by default.
- **Safety net.** If the renderer ever reports an error after the light is attached, the script removes the light, switches itself off and remembers that.
- **No network access.** Everything runs locally in your browser.

## Install

1. Install a userscript manager such as [Tampermonkey](https://www.tampermonkey.net/) (or Violentmonkey).
   - **Chrome / Edge:** recent versions require **Developer Mode** to be turned on at `chrome://extensions` (or `edge://extensions`) before any userscript will run.
2. Install the script:
   - Greasy Fork: `https://greasyfork.org/YOUR_SCRIPT_LINK`
   - or open the raw file: `https://github.com/YOUR_USERNAME/YOUR_REPO/raw/main/geofs-cockpit-environment.user.js`
3. Open [GeoFS](https://www.geo-fs.com/geofs.php), start a flight, and look for the **💡 Cockpit Environment** panel at the top-left.

The script runs on `https://*.geo-fs.com/*`.

## Quick start

1. Open the **Light** tab.
2. Check the status line. It should say **"3D light: shader on N models"**. That means the script found your aircraft's 3D model and attached the light.
3. To test in daylight, set **Mode** (top of the panel) to **Night**. In cockpit view the interior should light up.
4. Too dim? Press **See everything**, or raise **Intensity** and **Radius**.
5. Set Mode back to **Auto** to follow the real sun.

## The panel

Drag the header to move the panel. A click on the header collapses it and a double-click puts it back in its default position. Keys you type inside the panel are not passed to the simulator, so you won't fly the aircraft by accident.

| Control | What it does |
|---|---|
| **Effects ON/OFF** | Turns every effect off and restores GeoFS's original rendering. |
| **Mode** | Auto (real sun) or a forced time of day. *Custom* shows a sun elevation slider from -25° to +40°. |
| **Light** tab | The 3D cockpit light (see below). |
| **Displays** tab | Day/night brightness of the flat on-screen instruments. |
| **Pick** tab | Choose which on-screen elements belong to PFD, ND, MFD/EICAS and Other. |
| **Overlay** tab | Optional screen glow, night darkening and sunrise/sunset tint. |
| **Profile** tab | Per-aircraft profile tools. |

### Light tab

| Setting | Range | Notes |
|---|---|---|
| Cockpit light (3D) | on/off | Per aircraft. |
| Always on | on/off | Keeps the light at full strength even in daylight. |
| Colour | 7 presets | Red keeps your night vision; white shows true texture colours. |
| Intensity | 0 to 4 | Maximum strength at night. |
| Radius | 1 to 15 m | Surfaces beyond this distance from your eye get no light. Bigger cockpits need a bigger radius. |
| Panel focus | 0 to 1 | 0 lights everything in range evenly; higher values favour the lower half of your view (the panel). |

At night the light is at full intensity. At sunset or sunrise it is partial, and it is zero in full daylight.

### Displays and Pick tabs (flat 2D instruments)

GeoFS draws some instruments (for example the attitude indicator panel) as normal web page elements. This script can change their brightness with a CSS filter.

- Brightness presets: *Always visible* (default), *Realistic* (70% at night), *Dim* (40%), *Night ops* (20%), *High daylight*.
- Sliders set the day and night brightness for each group. A group only affects elements you have assigned to it.
- **Scan for displays** lists likely instrument elements, with one-click assignment buttons. **Pick…** lets you click an element directly (↑ / ↓ select its parent / child, Esc cancels).
- The "Other" group starts with two guessed selectors (`.geofs-instruments`, `.geofs-instrument`). They do nothing harmful if they match nothing.

These sliders do **not** light the 3D cockpit. Use the Light tab for that.

### Overlay tab

| Setting | Default | Notes |
|---|---|---|
| Screen glow at night | off | A coloured glow across the bottom of the screen. A stand-in if the 3D light is unavailable. |
| Night darken | 0 | Makes the lower part of the screen darker. Leave at 0 if you want to see more. |
| Sunrise tint | 0.6 | Warm tint near sunrise and sunset, placed toward the sun's side of your view. |

### Profile tab

- Shows the detected aircraft and the profile in use.
- **Save as default for new aircraft** stores the current light and display settings as the starting point for aircraft you haven't used before.
- **Reset this aircraft** returns the current profile to its defaults.
- **Export** copies the profile as JSON. **Import…** loads one.
- **Print 3D debug info** writes the state of the 3D light to the browser console (F12). Please include this output in bug reports.

## How the 3D light works

1. The script walks the objects of `geofs.aircraft.instance` looking for Cesium `Model` objects (the aircraft body, cockpit and so on). If none are found, it falls back to models in the scene that surround the camera.
2. On each model it attaches a Cesium `CustomShader` that adds a small emissive term:

```glsl
void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material)
{
  vec3 p = fsInput.attributes.positionEC;
  float d = length(p);
  float fall = 1.0 - smoothstep(u_radius * 0.3, u_radius, d);
  float below = 1.0 - smoothstep(-0.6, 0.3, normalize(p).y);
  float focus = mix(1.0, below, u_panelFocus);
  material.emissive += material.diffuse * u_color * (u_strength * fall * focus);
}
```

3. `u_strength` follows the sun (smoothed several times a second), and `u_color`, `u_radius` and `u_panelFocus` come from your profile.

Because the light is measured from the **camera**, it only lights the cockpit in cockpit view and does not light the outside of the aircraft from the chase camera.

**Fallback.** If the Cesium version in GeoFS has no `CustomShader` (or a model already has its own custom shader), the script instead brightens the model's existing lighting (`lightColor`, image-based lighting). This basic mode may have little visible effect at night.

**Crash guard.** Before the first attach the script writes a flag to `localStorage`, and clears it after 150 frames have rendered normally. If the renderer raises an error, the light is removed, switched off and remembered as disabled. If the flag is still set the next time the page loads (the last session never rendered enough good frames), the light starts switched off. Re-enable it with **Try enabling it again** on the Light tab. If you reload the page within the first few seconds after the light attaches, this can trigger by mistake.

## Per-aircraft profiles

The profile key is derived from the aircraft name in GeoFS's aircraft record (`aircraftRecord.name`, falling back to the aircraft definition's name or id).

| Key | Recognised by | Starting light |
|---|---|---|
| A350 | "A350" | cool white |
| B777 | "777" | warm white |
| A320 | A318, A319, A320, A321 | cool white |
| B737 | "737" | warm white |
| B747 | "747" | amber |
| B787 | "787" | cool white |
| A380 | "A380" | cool white |
| A330 | "A330" | cool white |
| C172 | "172" or "Cessna" | red, close focus, small radius |
| Fighter | F-14/15/16/18/22/35, MiG, Su-xx, Eurofighter, Rafale, "fighter" | green, small radius |
| anything else | a slug of the aircraft name | your saved default, else generic |

These are only **starting values** for a new profile. Your changes are saved per aircraft and survive reloads.

## Configuration

Settings are stored in your browser's `localStorage` under `geofs_cockpit_env_v2` (profiles, mode, panel position, crash-guard flag). To start over, delete that key or use **Reset this aircraft**.

A few advanced constants are at the top of the script in the `CFG` block:

| Constant | Default | Meaning |
|---|---|---|
| `tickMs` | 1000 | How often the sun and aircraft are checked. |
| `lightMs` | 100 | Update step for the smooth light fade. |
| `scanEveryMs` | 10000 | How often the script re-scans for the aircraft's 3D models. |
| `overlayZ` | 4 | z-index of the 2D overlays. They never block clicks. |
| `guardFrames` | 150 | Frames that must render normally before the crash-guard flag is cleared. |

## Troubleshooting

| What you see | What it means / what to do |
|---|---|
| No panel at all | The userscript isn't running. Check that Tampermonkey shows it enabled on the GeoFS tab, that Developer Mode is on (Chrome/Edge), and that the page URL is on `geo-fs.com`. |
| `3D light: no aircraft model found yet` | The script couldn't find the aircraft's 3D model. Press **Rescan aircraft models**. If it persists, press **Print 3D debug info** and open an issue with the console output. |
| `3D light: basic mode (old Cesium)` | GeoFS's renderer has no `CustomShader`, so only the weak fallback is used. The effect may be small. |
| `3D light: Cesium not found` | The script couldn't see GeoFS's Cesium object. Open an issue. |
| `3D light: OFF (disabled after a render error)` | The shader caused a renderer error, or the last session may have crashed. Use **Try enabling it again**; if it happens again, open an issue with the console output. |
| Light works but the cockpit is still dark | Press **See everything**, or raise Intensity and Radius. Big cockpits need a larger radius. |
| Cockpit is lit only at the edges | Lower **Panel focus**. |
| Light is on in daylight | Check that Mode is **Auto**, and that **Always on** is unticked. |
| Panel says `Time: system clock` | GeoFS's own simulation clock wasn't available, so your computer's clock is used. If you change the in-game time of day and nothing happens, this is why. |
| Instruments (e.g. the attitude indicator) look dimmed | Set the Displays preset to **Always visible**, or remove the selectors on the Pick tab. |
| The Pick tool can't find a display | Many GeoFS instruments are drawn inside the 3D model and are not page elements. Those can't be picked, but the 3D light still lights them. |

## Known limitations

- **Experimental.** The 3D light depends on how GeoFS builds and renders its aircraft. This script was developed against assumptions about those internals and tested against a mock environment, not against every GeoFS aircraft. Please report what you see.
- **A soft lamp, not full lighting.** There are no shadows, and surfaces are lit by distance to your eye, not by their orientation.
- **Instruments drawn inside the 3D model** can't be individually brightened or dimmed. They are lit like any other surface.
- **The sun has no atmospheric refraction.** Sunrise and sunset times can be a minute or two off from published tables.
- **Aircraft detection** relies on GeoFS's aircraft record. If it can't find a name, all aircraft share a `default` profile.
- **The 2D overlays** (tint, glow, darken) are screen-space effects, not lighting.
- Needs a desktop browser. Touch devices are not tested.

## Privacy

No data leaves your browser. The script makes no network requests and has no analytics. It stores your settings in `localStorage` only.

## Development

It is a single file with no build step: `geofs-cockpit-environment.user.js`. There is a debug object at `window.__gceDebug` (store, state, the 3D light state and some helper functions) for inspecting it from the browser console.

Bug reports are most useful with:
- your browser and userscript manager,
- the aircraft you were flying,
- the panel's status line,
- the output of **Print 3D debug info** from the console.

## Credits

- Solar position uses the NOAA solar-position algorithm.
- Lighting is applied through [CesiumJS](https://cesium.com/platform/cesiumjs/), which GeoFS uses for rendering.

## License

MIT. See `LICENSE`.

## Changelog

- **2.0.0** Real 3D cockpit light through Cesium `CustomShader`, with fallback and render-crash guard. 2D display dimming and screen overlays are no longer on by default. New storage key (`geofs_cockpit_env_v2`), so settings from 1.0.0 are not carried over.
- **1.0.0** First prototype: sun-based day/night with 2D instrument brightness and screen overlays only.
