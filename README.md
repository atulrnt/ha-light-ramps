# Light Ramps

Light Ramps is a custom Home Assistant integration for daily lighting schedules with configurable sunrise and sunset ramps. It talks to Home Assistant `light` entities rather than to a vendor API. The schedule runs even when the dashboard is closed.

## Features

- One schedule per selected light or group. Start and fully-off times use Home Assistant's local time; schedules can cross midnight.
- Shared ramp duration from 0 to 120 minutes in 10-minute increments, and 1 to 60 steps per ramp.
- Linear, S-curve, gentle-start and quick-start brightness profiles. The descent reverses the brightness levels before switching off. There is no fixed 1% endpoint; the smallest representable nonzero level is set by the light's brightness scale. Adjacent steps may look identical on hardware with limited resolution.
- Optional start and target white temperatures, or RGB colors, where the target advertises support. The sunset ramp reverses the endpoints. Brightness-only mode leaves color unchanged.
- Bundled Lovelace card with a two-handle time slider and a live intensity preview. Changing a draft does not operate any light.

## Install for testing

This is an early development project, not yet in the HACS default catalog. Use a test Home Assistant first.

1. In HACS, add `https://github.com/atulrnt/ha-light-ramps` as a custom repository, category **Integration**, and download a version that contains the integration. Restart Home Assistant.
2. In **Settings → Devices & services → Add integration**, choose **Light Ramps**. Pick a dimmable light or a light group and name the schedule. New schedules are disabled until you enable them.
3. Refresh your browser, then edit your dashboard and select **Add card → Light Ramps**. The integration loads the card automatically. No manual resource or YAML is needed.

4. Set the schedule in the card, enable it, and save. Use an administrator account to manage schedules. Disable any other schedule targeting the same lamps before enabling this one.

Only future scheduled steps run after a restart or edit; the integration does not replay missed commands or claim that a light physically reached the requested level. Avoid overlapping groups and individual lights controlled by different schedules. Device and transport behavior may vary.

Upgrading from beta.1? If you manually added `/light_ramps/light-ramps-card.js` as a dashboard resource, you can remove that resource after upgrading and refreshing. Keep the card itself; existing dashboard cards continue to work.

See [development and release checks](docs/development.md). Licensed under the [GNU General Public License, version 3](LICENSE).
