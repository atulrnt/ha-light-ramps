# Light Ramps

Light Ramps is a custom Home Assistant integration for daily lighting schedules with configurable sunrise and sunset ramps. It talks to Home Assistant `light` entities rather than to a vendor API. The schedule runs even when the dashboard is closed.

## Features

- Multiple named schedules. Start and fully-off times use Home Assistant's local time; schedules can cross midnight.
- Shared ramp duration from 0 to 15 minutes in one-minute increments, then up to 120 minutes in five-minute increments. The available step count depends on the duration (up to 60), to space commands in a ramp by at least 30 seconds in the daily plan.
- Linear, S-curve, gentle-start and quick-start brightness profiles. The descent reverses the brightness levels before switching off. There is no fixed 1% endpoint; the smallest representable nonzero level is set by the light's brightness scale. Adjacent steps may look identical on hardware with limited resolution.
- Optional start and target white temperatures, or RGB colors, where the target advertises support. The sunset ramp reverses the endpoints. Brightness-only mode leaves color unchanged.
- Bundled Lovelace card that shows the planned color and brightness over the day, with a live progress marker. It fills the space you give it.
- All schedule settings are edited in the card's visual editor (two-handle time slider, curve buttons, color controls) and saved with the card by Home Assistant's own **Save** button.

## Install

Light Ramps is not yet in the HACS default catalog. Add it as a custom repository.

1. In HACS, add `https://github.com/atulrnt/ha-light-ramps` as a custom repository, category **Integration**, and download a version that contains the integration. Restart Home Assistant.
2. In **Settings → Devices & services → Add integration**, choose **Light Ramps**. Pick a dimmable light or a light group and name the schedule. New schedules are disabled until you enable them.
3. Refresh your browser, then edit your dashboard and select **Add card → Light Ramps**. Choose the schedule in the card editor. No manual resource or YAML is needed.

4. In the same editor, set the schedule, turn on **Enabled**, and press Home Assistant's **Save** button. Use an administrator account. Disable any other schedule targeting the same lamps before enabling this one.

Only future scheduled steps run after a restart or edit; the integration does not replay missed commands or claim that a light physically reached the requested level. Avoid overlapping groups and individual lights controlled by different schedules. Device and transport behavior may vary.

## Configure schedules and cards

Add the **Light Ramps** integration again for each additional schedule. Give the schedules distinct names if you want to target them by name. Use `entry_id` to pin an exact Home Assistant config entry instead, or omit both to show the schedule selector when multiple schedules exist.

Leave a gap between enabled schedules that control the same light. Light Ramps does not apply settings whose window overlaps or touches another enabled schedule for shared targets or known group members. That check uses the members visible to Home Assistant at the time: it cannot detect hidden membership or later changes. Review your schedules if group membership changes. The dot shows the position of the applied schedule, not the brightness physically reported by the lamp.

### The card is the source of truth

The `settings` block of a saved card is what the scheduler uses:

- **One configuring card per schedule.** Other cards showing the same schedule should have no `settings`; they are view-only. Cards with different settings for one schedule are reported as a conflict.
- **Removing a card does not stop its schedule.** The last applied settings stay. Turn **Enabled** off and save first if you want it to stop.
- **Safety holds.** No card settings are applied while a dashboard has not loaded once since startup. Overlapping windows involving an unavailable light group are held. Held settings are re-checked at the next dashboard save. A rejected card stays saved and applies later if its blocker goes away.
- **Upgrading.** Existing schedules keep running unchanged until a card with `settings` is saved. Existing cards without `settings` only display.
- Invalid settings are not applied. The editor warns before you save, and the card says *Card settings not applied* afterwards.

The editor adds `settings` only once you change a schedule control. Choosing another schedule removes the block, so one schedule's settings are never copied to another.

### Card layout and options

In a **Sections** view, resize the card in its **Layout** tab: the graph fills the rows you give it (4 by default, at least 2). To make it span a wider section, increase the section width and enable **Full width card**.

A card with neither `entry_id` nor `schedule` shows the first schedule; choose one in the editor to change its settings. A new card stays inactive until you choose a schedule.

**Show code editor** still works if you prefer YAML:

```yaml
type: custom:light-ramps-card
schedule: Aquarium daytime
title: Aquarium lighting
settings:
  start: "09:00"
  end: "17:00"
  duration: 60
  steps: 6
  brightness: 40
  curve: smooth
  enabled: true
  mode: temperature
  start_kelvin: 2700
  end_kelvin: 5000
hide:
  - times
```

`settings` accepts `start`, `end` (quoted `HH:MM` or integer minutes after midnight), `duration`, `steps`, `brightness`, `curve` (`linear`, `smooth`, `gentle`, `quick`), `enabled`, `mode` (`brightness`, `temperature`, `rgb`), `start_kelvin`, `end_kelvin`, `start_rgb` and `end_rgb` (RGB arrays such as `[255, 160, 80]`). Omitted fields take the scheduler defaults (09:00–17:00, 60 minutes, 6 steps, 40 %, linear, brightness only, **disabled**), not the values currently applied. Set Kelvin endpoints only within the selected light's advertised range; groups use the range shared by all members.

`title` replaces the schedule name; an empty string hides it. `hide` can contain `title`, `times` (start and end labels) or `status` (the *Disabled* label; the graph stays dimmed).

Options from earlier versions are accepted and ignored: `defaults`, `collapsed`, and `hide` entries for controls that moved to the editor. `defaults` no longer applies; use `settings`.

See [development and release checks](docs/development.md). Licensed under the [GNU General Public License, version 3](LICENSE).
