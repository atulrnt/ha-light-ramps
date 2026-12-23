# Development

Keep the scheduler independent of the dashboard. The integration owns the
persisted profile, validates changes, and dispatches light commands at the next
future boundary; the bundled card edits profiles using Home Assistant's WebSocket.

## First implementation and release gates

1. Test the pure planner for curves, zero duration, one step, a complete sunset,
   overnight windows, and daylight-saving transitions.
2. Test the integration in an isolated Home Assistant with simulated lights:
   config flow, authenticated/admin-only saves, persistence, scheduled payloads,
   and unload. Do not test by connecting to a production instance.
3. Test the card against a mock backend in a browser at mobile and desktop sizes.
   Check slider limits, unchanged drafts, validation, and no calls while dragging.
4. Review the public diff, push a feature branch, and open a draft pull request.
   Do not tag a release or submit to the HACS default catalog until installation
   and upgrade have been exercised through HACS.

Run isolated backend tests with Python 3.14 and `uv`:

```sh
uv run --no-project --python 3.14 --with 'homeassistant==2026.12.3' \
  --with pytest --with pytest-asyncio python -m pytest -q \
  -o asyncio_default_fixture_loop_scope=function
node --check custom_components/light_ramps/www/light-ramps-card.js
```

Open `tests/frontend/light-ramps-card.html` and
`tests/frontend/light-ramps-editor.html` directly in Chromium with the tab in
the foreground. The fixtures inject a synthetic `hass` object and do not
contact any Home Assistant instance.
