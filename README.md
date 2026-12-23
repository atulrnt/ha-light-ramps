# Light Ramps

Light Ramps is a custom Home Assistant integration for daily lighting schedules with configurable sunrise and sunset ramps. It talks to Home Assistant `light` entities rather than to a vendor API. The schedule runs even when the dashboard is closed.

## Features

- Multiple named schedules. Start and fully-off times use Home Assistant's local time; schedules can cross midnight.
- Shared ramp duration from 0 to 15 minutes in one-minute increments, then up to 120 minutes in five-minute increments. The available step count depends on the duration (up to 60), to space commands in a ramp by at least 30 seconds in the daily plan.
- Linear, S-curve, gentle-start and quick-start brightness profiles. The descent reverses the brightness levels before switching off. There is no fixed 1% endpoint; the smallest representable nonzero level is set by the light's brightness scale. Adjacent steps may look identical on hardware with limited resolution.
- Optional start and target white temperatures, or RGB colors, where the target advertises support. The sunset ramp reverses the endpoints. Brightness-only mode leaves color unchanged.
- Bundled Lovelace card with a visual configuration editor, two-handle time slider, curve buttons, and collapsible controls. The color and brightness chart shows the planned output with a live position marker. Changing a draft does not operate any light.

## Install

Light Ramps is not yet in the HACS default catalog. Add it as a custom repository.

1. In HACS, add `https://github.com/atulrnt/ha-light-ramps` as a custom repository, category **Integration**, and download a version that contains the integration. Restart Home Assistant.
2. In **Settings → Devices & services → Add integration**, choose **Light Ramps**. Pick a dimmable light or a light group and name the schedule. New schedules are disabled until you enable them.
3. Refresh your browser, then edit your dashboard and select **Add card → Light Ramps**. Choose the schedule in the card editor. No manual resource or YAML is needed.

4. Set the schedule in the card, enable it, and save. Use an administrator account to manage schedules. Disable any other schedule targeting the same lamps before enabling this one.

Only future scheduled steps run after a restart or edit; the integration does not replay missed commands or claim that a light physically reached the requested level. Avoid overlapping groups and individual lights controlled by different schedules. Device and transport behavior may vary.

## Configure schedules and cards

Add the **Light Ramps** integration again for each additional schedule. Give the schedules distinct names if you want to target them by name. Use `entry_id` to pin an exact Home Assistant config entry instead, or omit both to show the schedule selector when multiple schedules exist.

Leave a gap between enabled schedules that control the same light. At save time, Light Ramps rejects overlapping or adjacent windows for shared targets or known group members. That check uses the members visible to Home Assistant at the time: it cannot detect hidden membership or changes after the save. Review your schedules if group membership changes. The dot shows the position of the saved schedule, not the brightness physically reported by the lamp.

In a **Sections** view, resize the card in its **Layout** tab. To make it span a wider section, increase the section width and enable **Full width card**. The controls switch columns based on the actual width of the card, not the size of the screen.

Use the visual card editor to choose a schedule, set the title, start with the controls collapsed, prefill settings, or hide elements. The arrow on the card shows or hides its controls without changing the schedule. **Show code editor** still works if you prefer YAML:

```yaml
type: custom:light-ramps-card
schedule: Aquarium daytime
title: Aquarium lighting
collapsed: true
defaults:
  start: "09:00"
  end: "17:00"
  duration: 60
  steps: 6
  curve: smooth
  mode: temperature
  brightness: 40
hide:
  - schedule
  - mode
```

`defaults` seeds a local draft; it does not save the schedule or operate the light. The card still requires an explicit save. The supported defaults are `start`, `end` (quoted `HH:MM` or integer minutes after midnight), `duration`, `steps`, `brightness`, `curve` (`linear`, `smooth`, `gentle`, `quick`), `mode` (`brightness`, `temperature`, `rgb`), `start_kelvin`, `end_kelvin`, `start_rgb`, `end_rgb` (RGB arrays such as `[255, 160, 80]`), and `enabled`. Set Kelvin endpoints only within the selected light's advertised range; groups use the range shared by all members.

Older `steps` presets above the new limit are capped in the draft without rewriting the card YAML. A new card without a selected schedule stays inactive and prompts you to choose one in its editor.

`hide` can contain any of `title`, `schedule`, `start`, `end`, `timeline`, `preview`, `duration`, `steps`, `curve`, `mode`, `start_kelvin`, `end_kelvin`, `start_rgb`, `end_rgb`, `brightness`, `enabled`, `save`, or `status`. Hiding a control does not change its value. For example, hide `save` for a card that does not offer a save action.

See [development and release checks](docs/development.md). Licensed under the [GNU General Public License, version 3](LICENSE).
