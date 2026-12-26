# Development

The integration validates the `settings` block of saved dashboard cards,
persists what it applies, and dispatches light commands at the next future
boundary, whether or not a dashboard is open. The bundled card only displays
schedules; its editor writes card configuration and uses Home Assistant's
WebSocket to list and validate, never to save.

## First implementation and release gates

1. Test the pure planner for curves, zero duration, one step, a complete sunset,
   overnight windows, and daylight-saving transitions.
2. Test the integration in an isolated Home Assistant with simulated lights:
   config flow, authenticated/admin-only saves, persistence, scheduled payloads,
   and unload. Do not test by connecting to a production instance.
3. Test the card and editor against a mock backend in a browser at mobile and
   desktop sizes. Check graph sizing, slider limits, that opening the editor
   changes nothing, validation warnings, and that nothing is saved by the card.
4. Review the public diff, push a feature branch, and open a draft pull request.
   Do not tag a release or submit to the HACS default catalog until installation
   and upgrade have been exercised through HACS.

Run isolated backend tests with Python 3.14 and `uv`:

```sh
uv run --no-project --python 3.14 --with 'homeassistant==2026.12.3' \
  --with pytest --with pytest-asyncio python -m pytest -q \
  -o asyncio_default_fixture_loop_scope=function
node --check custom_components/light_ramps/www/light-ramps-card.js
node --check custom_components/light_ramps/www/light-ramps-editor.js
```

Run the card and editor tests in headless Chromium:

```sh
uv run --no-project --with-requirements tests/frontend/requirements.txt \
  playwright install chromium-headless-shell
uv run --no-project --with-requirements tests/frontend/requirements.txt \
  python tests/frontend/run.py
```

You can also open `tests/frontend/light-ramps-card.html` and
`tests/frontend/light-ramps-editor.html` directly in Chromium with the tab in
the foreground. The fixtures inject a synthetic `hass` object and do not
contact any Home Assistant instance.

CI runs the backend tests on the minimum version from `hacs.json` and on the
version pinned in `tests/requirements-current.txt`. Bump that file and the
command above when moving to a new Home Assistant release.
