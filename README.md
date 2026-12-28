# Light Ramps

[![CI](https://github.com/atulrnt/ha-light-ramps/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/atulrnt/ha-light-ramps/actions/workflows/ci.yml) [![HACS](https://github.com/atulrnt/ha-light-ramps/actions/workflows/hacs.yml/badge.svg)](https://github.com/atulrnt/ha-light-ramps/actions/workflows/hacs.yml) [![Hassfest](https://github.com/atulrnt/ha-light-ramps/actions/workflows/hassfest.yml/badge.svg)](https://github.com/atulrnt/ha-light-ramps/actions/workflows/hassfest.yml)

**A sunrise and sunset for your Home Assistant lights.** Pick a start time, an end time and a target brightness. Light Ramps fades your lights up, holds them, then fades them back down every day.

![The Light Ramps card: a ramp up from 09:00, a 66% plateau and a ramp down to 18:00, with a dot at the current time](docs/images/card.png)

*The card shows the day's plan in its real colors. The dot is where the schedule is now.*

![Animation: changing brightness, times, ramp duration and curve in the card editor while the card preview updates](docs/images/demo.gif)

*Change your day in seconds (recorded with simulated data).*

It works with any dimmable Home Assistant light or light group, and keeps running when the dashboard is closed.

<!-- ha-marketplace:exclude-start -->
## Installation

Requires Home Assistant 2026.12.0 or later.

[![Open your Home Assistant instance and open this repository in the Marketplace.](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=atulrnt&repository=ha-light-ramps&category=integration)

To add the repository by hand:

1. Go to **Settings → Marketplace** and select **Add from link**. Home Assistant asks you to connect a GitHub account if you have not done so yet.
2. Enter `https://github.com/atulrnt/ha-light-ramps` and select **Add**.
3. Open **Light Ramps** in the list and select **Install**.
4. Restart Home Assistant if it asks you to.
<!-- ha-marketplace:exclude-end -->

## Quick start

1. **Create a schedule.** Go to **Settings → Devices & services → Add integration → Light Ramps**, pick a light and give the schedule a name.
2. **Add the card.** Refresh your browser, edit a dashboard, select **Add card → Light Ramps** and choose your schedule.
3. **Set and save.** Adjust the schedule, turn on **Enabled**, then press Home Assistant's **Save** button.

Both the card and its editor need an administrator account; other users see a message instead of the schedule.

> [!IMPORTANT]
> Turn off any automation or other schedule that controls the same lights, or they will fight each other.

To rename a schedule or move it to another light, open **Settings → Devices & services → Light Ramps**, then **⋮ → Reconfigure** on the schedule. Its settings are kept. The previous light is not turned off for you, and cards that select the schedule by name (`schedule:`) must be updated after a rename.

## Set up your day

Everything is edited in the card's configuration, with a live preview next to it.

![The card editor: schedule selection, title, time range and ramp settings, with the card preview on the right](docs/images/editor.png)

| Setting | What it does |
| --- | --- |
| **Start lighting / Lights fully off** | When the day begins and ends, in Home Assistant's local time. It can cross midnight. |
| **Ramp duration** | How long the fade up takes, and the fade down. Up to 2 hours; 0 switches directly. Both fades must fit between the start and end times. |
| **Steps per ramp** | How many changes make up a fade, up to 60 and at least 30 seconds apart in the daily plan. |
| **Brightness curve** | Linear, S-curve, gentle start or quick start. |
| **Target brightness** | The level held between the two fades. |
| **Lighting mode** | Brightness only, or white temperature or RGB color if your light supports it. The fade down reverses the colors. |
| **Enabled** | Nothing is sent to your lights until this is on and saved. |

After a restart or an edit, only future steps run; missed commands are not replayed.

## Configure schedules and cards

Add the **Light Ramps** integration again for each additional schedule. Give the schedules distinct names if you want to target them by name. The card editor pins the schedule you choose by `entry_id`, its exact Home Assistant config entry; in YAML you can use `schedule` with its name instead.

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

`settings` accepts `start`, `end` (quoted `HH:MM` or integer minutes after midnight), `duration`, `steps`, `brightness`, `curve` (`linear`, `smooth`, `gentle`, `quick`), `enabled`, `mode` (`brightness`, `temperature`, `rgb`), `start_kelvin`, `end_kelvin`, `start_rgb` and `end_rgb` (RGB arrays such as `[255, 160, 80]`). Omitted fields take the scheduler defaults (09:00–17:00, 60 minutes, 6 steps, 40 %, linear, brightness only, **disabled**), not the values currently applied. `duration` is 0 to 15 minutes, or a multiple of 5 up to 120. `steps` is at most twice the duration in minutes, up to 60 (1 when `duration` is 0); if omitted, it is lowered to fit a short ramp. `temperature` needs both Kelvin endpoints and `rgb` needs both RGB endpoints. Set Kelvin endpoints only within the selected light's advertised range; groups use the range shared by all members.

`title` replaces the schedule name; an empty string hides it. `hide` can contain `title`, `times` (start and end labels) or `status` (the *Disabled* label; the graph stays dimmed).

Options from earlier versions are accepted and ignored: `defaults`, `collapsed`, and `hide` entries for controls that moved to the editor. `defaults` no longer applies; use `settings`.

See [development and release checks](docs/development.md). Licensed under the [GNU General Public License, version 3](LICENSE).
