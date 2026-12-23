"""Tests for the pure planner; no Home Assistant package is needed."""

import importlib.util
import json
import sys
import unittest
from dataclasses import FrozenInstanceError, replace
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

# Loading this file directly keeps the integration's __init__ out of the tests.
path = Path(__file__).resolve().parents[1] / "custom_components/light_ramps/planner.py"
spec = importlib.util.spec_from_file_location("_light_ramps_planner", path)
assert spec is not None and spec.loader is not None
planner = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = planner
spec.loader.exec_module(planner)
Settings, cycle, next_event = planner.Settings, planner.cycle, planner.next_event
UTC = timezone.utc


class SettingsTests(unittest.TestCase):
    def test_defaults_and_frozen_fields(self):
        settings = Settings.from_dict({})
        self.assertEqual(settings, Settings())
        self.assertEqual(settings.to_dict(), {
            "start_minute": 540,
            "end_minute": 1020,
            "duration_minutes": 60,
            "steps": 6,
            "brightness": 40,
            "curve": "linear",
            "enabled": False,
            "mode": "brightness",
            "start_kelvin": None,
            "end_kelvin": None,
            "start_rgb": None,
            "end_rgb": None,
        })
        with self.assertRaises(FrozenInstanceError):
            settings.enabled = True

    def test_json_round_trip(self):
        rgb = [0, 100, 255]
        settings = Settings.from_dict({"mode": "rgb", "start_rgb": rgb, "end_rgb": [255, 0, 1]})
        rgb[0] = 100
        self.assertEqual(settings.start_rgb, (0, 100, 255))
        encoded = settings.to_dict()
        self.assertEqual(encoded["start_rgb"], [0, 100, 255])
        self.assertEqual(Settings.from_dict(json.loads(json.dumps(encoded))), settings)

    def test_invalid_settings(self):
        for invalid in (
            [], {"unknown": 1}, {"start_minute": -1}, {"end_minute": 1440},
            {"start_minute": "540"}, {"end_minute": True}, {"end_minute": 540},
            {"duration_minutes": -10}, {"duration_minutes": 130},
            {"duration_minutes": 16}, {"duration_minutes": 30.0},
            {"duration_minutes": 0, "steps": 2}, {"duration_minutes": 1, "steps": 3},
            {"steps": 0}, {"steps": 61}, {"steps": False},
            {"brightness": 0}, {"brightness": 101}, {"brightness": 50.0},
            {"curve": "LINEAR"}, {"mode": None}, {"enabled": 1},
            {"mode": "temperature", "start_kelvin": 2700},
            {"start_kelvin": True}, {"end_kelvin": 0},
            {"mode": "rgb", "end_rgb": [0, 0, 0]},
            {"start_rgb": [1, 2]}, {"end_rgb": "123"},
            {"start_rgb": [1, 2, 256]}, {"end_rgb": [1, -1, 255]},
            {"start_rgb": [1, 2, False]}, {"end_rgb": [1, 2, 3.0]},
            {"start_minute": 1380, "end_minute": 30, "duration_minutes": 60},
        ):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                Settings.from_dict(invalid)

    def test_duration_grid_and_step_capacity(self):
        allowed = {*range(16), *range(20, 121, 5)}
        for duration in range(121):
            with self.subTest(duration=duration):
                if duration not in allowed:
                    with self.assertRaisesRegex(ValueError, "duration_minutes"):
                        Settings(duration_minutes=duration, steps=1)
                    continue
                maximum = 1 if duration == 0 else min(60, 2 * duration)
                self.assertEqual(planner.max_steps_for_duration(duration), maximum)
                Settings(duration_minutes=duration, steps=maximum)
                with self.assertRaisesRegex(ValueError, rf"steps must be 1\.\.{maximum}$"):
                    Settings(duration_minutes=duration, steps=maximum + 1)

    def test_only_storage_clamps_legacy_counts(self):
        for duration, expected in ((0, 1), (10, 20), (20, 40), (30, 60)):
            with self.subTest(duration=duration):
                saved = {"duration_minutes": duration, "steps": 60}
                self.assertEqual(Settings.from_storage(saved).steps, expected)
                self.assertEqual(saved["steps"], 60)
        for steps in (0, 61, True, "60"):
            with self.assertRaisesRegex(ValueError, "steps"):
                Settings.from_storage({"duration_minutes": 10, "steps": steps})


class CycleTests(unittest.TestCase):
    def test_maximum_density_with_touching_ramps_and_short_plateau(self):
        for duration in (*range(1, 16), *range(20, 121, 5)):
            for plateau in (0, 1):
                with self.subTest(duration=duration, plateau=plateau):
                    settings = Settings(
                        start_minute=1439,
                        end_minute=2 * duration + plateau - 1,
                        duration_minutes=duration,
                        steps=planner.max_steps_for_duration(duration),
                        brightness=100,
                    )
                    events = cycle(settings)
                    offsets = [offset for offset, _ in events]
                    self.assertEqual(len(events), 2 * settings.steps + bool(plateau))
                    self.assertEqual(events[settings.steps - 1], (duration * 60, {"brightness": 255}))
                    self.assertEqual(events[-1], ((2 * duration + plateau) * 60, None))
                    self.assertTrue(all(b - a >= 30 for a, b in zip(offsets, offsets[1:])))
                    if duration <= 30:
                        self.assertEqual(offsets[-1] - offsets[-2], 30)

    def test_mirrored_visible_steps_and_off(self):
        events = cycle(Settings(duration_minutes=10, steps=3, brightness=60))
        self.assertEqual(events, [
            (0, {"brightness": 51}),
            (300, {"brightness": 102}),
            (600, {"brightness": 153}),
            (28200, {"brightness": 153}),
            (28400, {"brightness": 102}),
            (28600, {"brightness": 51}),
            (28800, None),
        ])

    def test_easings_and_device_floor(self):
        for curve, expected in (
            ("linear", [64, 128, 191, 255]),
            ("smooth", [40, 128, 215, 255]),
            ("gentle", [16, 64, 143, 255]),
            ("quick", [112, 191, 239, 255]),
        ):
            with self.subTest(curve=curve):
                events = cycle(Settings(steps=4, brightness=100, curve=curve))
                self.assertEqual([payload["brightness"] for _, payload in events[:4]], expected)
        events = cycle(Settings(steps=60, brightness=1, curve="gentle"))
        self.assertEqual(events[0][1], {"brightness": 1})
        self.assertEqual(events[-2][1], {"brightness": 1})

    def test_color_endpoints_are_linear_even_when_brightness_is_not(self):
        for fields, key, values in (
            ({"mode": "temperature", "start_kelvin": 2700, "end_kelvin": 5100},
             "color_temp_kelvin", [2700, 3500, 4300, 5100]),
            ({"mode": "rgb", "start_rgb": [0, 240, 6], "end_rgb": [255, 90, 0]},
             "rgb_color", [(0, 240, 6), (85, 190, 4), (170, 140, 2), (255, 90, 0)]),
        ):
            with self.subTest(mode=fields["mode"]):
                events = cycle(Settings.from_dict({"curve": "gentle", "steps": 4, **fields}))
                self.assertEqual([payload[key] for _, payload in events[:-1]],
                                 values + values[::-1])
                self.assertTrue(all(set(payload) == {"brightness", key}
                                    for _, payload in events[:-1]))

    def test_no_fade_uses_target_color_and_brightness(self):
        base = Settings(mode="temperature", start_kelvin=2700, end_kelvin=5000)
        for settings in (replace(base, duration_minutes=0, steps=1), replace(base, steps=1)):
            with self.subTest(settings=settings):
                self.assertEqual(cycle(settings), [
                    (0, {"brightness": 102, "color_temp_kelvin": 5000}),
                    (28800, None),
                ])


class WindowTests(unittest.TestCase):
    def test_conflicts_repeat_across_midnight_and_include_touching(self):
        def profile(start, end):
            return Settings(start_minute=start, end_minute=end, duration_minutes=0,
                            steps=1, enabled=True)

        night = profile(1380, 0)
        for other, expected in (
            (profile(0, 60), True),
            (profile(1, 60), False),
            (profile(1320, 1380), True),
            (profile(1330, 60), True),
            (profile(1390, 1410), True),
            (replace(night, enabled=False), False),
        ):
            with self.subTest(other=other):
                self.assertEqual(planner.windows_conflict(night, other), expected)
                self.assertEqual(planner.windows_conflict(other, night), expected)

    def test_gap_clamps_start_and_empty_window_is_skipped(self):
        zone = ZoneInfo("America/New_York")
        now = datetime(2026, 3, 8, 1, 50, tzinfo=zone)
        settings = Settings(start_minute=130, end_minute=240, enabled=True,
                            duration_minutes=0, steps=1)
        self.assertEqual(planner.cycle_window(settings, now), (
            datetime(2026, 3, 8, 7, tzinfo=UTC), datetime(2026, 3, 8, 8, tzinfo=UTC)
        ))
        self.assertEqual(planner.cycle_window(replace(settings, end_minute=160), now), (
            datetime(2026, 3, 9, 6, 10, tzinfo=UTC), datetime(2026, 3, 9, 6, 40, tzinfo=UTC)
        ))

    def test_fall_repeat_can_be_inside_cycle_before_wall_start(self):
        zone = ZoneInfo("America/New_York")
        now = datetime(2026, 11, 1, 1, 0, tzinfo=zone, fold=1)
        settings = Settings(start_minute=75, end_minute=150, enabled=True,
                            duration_minutes=0, steps=1)
        self.assertEqual(planner.cycle_window(settings, now), (
            datetime(2026, 11, 1, 5, 15, tzinfo=UTC), datetime(2026, 11, 1, 7, 30, tzinfo=UTC)
        ))
        self.assertEqual(planner.cycle_timeline(settings, now), [
            (datetime(2026, 11, 1, 5, 15, tzinfo=UTC), 0),
            (datetime(2026, 11, 1, 7, 30, tzinfo=UTC), 4500),
        ])

    def test_timeline_preserves_nominal_offsets_when_a_bound_is_in_the_gap(self):
        zone = ZoneInfo("Europe/Paris")
        now = datetime(2026, 3, 29, 1, 55, tzinfo=zone)
        transition = datetime(2026, 3, 29, 1, tzinfo=UTC)
        start_in_gap = Settings(start_minute=130, end_minute=240, enabled=True,
                                duration_minutes=40, steps=3)
        timeline = planner.cycle_timeline(start_in_gap, now)
        self.assertEqual(timeline[0], (transition, 2400))
        end_in_gap = Settings(start_minute=60, end_minute=170, enabled=True,
                              duration_minutes=50, steps=3)
        timeline = planner.cycle_timeline(end_in_gap, now)
        self.assertEqual(timeline[-1], (transition, 6600))
        self.assertEqual([offset for instant, offset in timeline if instant == transition], [6600])
        at, payload = next_event(end_in_gap, now)
        self.assertEqual(at.astimezone(UTC), transition)
        self.assertIsNone(payload)


class NextEventTests(unittest.TestCase):
    def test_disabled_and_naive_time(self):
        self.assertIsNone(next_event(Settings(), datetime(2026, 1, 1, tzinfo=UTC)))
        with self.assertRaisesRegex(ValueError, "timezone-aware"):
            next_event(Settings(enabled=True), datetime(2026, 1, 1))

    def test_elapsed_steps_and_equal_instants_are_not_replayed(self):
        settings = Settings(enabled=True, duration_minutes=10, steps=3)
        self.assertEqual(next_event(settings, datetime(2026, 1, 1, 8, 59, tzinfo=UTC)),
                         (datetime(2026, 1, 1, 9, tzinfo=UTC), {"brightness": 34}))
        self.assertEqual(next_event(settings, datetime(2026, 1, 1, 9, 5, tzinfo=UTC)),
                         (datetime(2026, 1, 1, 9, 10, tzinfo=UTC), {"brightness": 102}))
        self.assertEqual(next_event(settings, datetime(2026, 1, 1, 17, tzinfo=UTC)),
                         (datetime(2026, 1, 2, 9, tzinfo=UTC), {"brightness": 34}))

    def test_overnight_ramp_straddles_midnight(self):
        settings = Settings(start_minute=1435, end_minute=90, enabled=True,
                            duration_minutes=10, steps=3)
        self.assertEqual(next_event(settings, datetime(2026, 1, 1, 23, 55, tzinfo=UTC)),
                         (datetime(2026, 1, 2, tzinfo=UTC), {"brightness": 68}))
        self.assertEqual(next_event(settings, datetime(2026, 1, 2, 1, 29, tzinfo=UTC)),
                         (datetime(2026, 1, 2, 1, 30, tzinfo=UTC), None))

    def test_spring_gap_collapses_to_latest_state_without_reordering(self):
        zone = ZoneInfo("America/New_York")
        settings = Settings(start_minute=110, end_minute=240, enabled=True,
                            duration_minutes=60, steps=4)
        now = datetime(2026, 3, 8, 1, 50, tzinfo=zone)
        at, payload = next_event(settings, now)
        self.assertEqual(at.isoformat(), "2026-03-08T03:00:00-04:00")
        self.assertEqual(payload, {"brightness": 102})
        at, payload = next_event(settings, at)
        self.assertEqual(at.isoformat(), "2026-03-08T03:15:00-04:00")
        self.assertEqual(payload, {"brightness": 76})

    def test_non_hour_gap_uses_actual_transition_time(self):
        zone = ZoneInfo("Australia/Lord_Howe")
        settings = Settings(start_minute=130, end_minute=240, enabled=True,
                            duration_minutes=0, steps=1)
        at, _ = next_event(settings, datetime(2026, 10, 4, 1, 50, tzinfo=zone))
        self.assertEqual(at.isoformat(), "2026-10-04T02:30:00+11:00")

    def test_spring_gap_can_compress_nominal_spacing(self):
        zone = ZoneInfo("America/New_York")
        settings = Settings(start_minute=119, end_minute=182, enabled=True,
                            duration_minutes=2, steps=4)
        before_jump = datetime(2026, 3, 8, 1, 59, 40, tzinfo=zone)
        at, payload = next_event(settings, before_jump)
        self.assertEqual(at.isoformat(), "2026-03-08T03:00:00-04:00")
        self.assertEqual(at.astimezone(UTC) - before_jump.astimezone(UTC), timedelta(seconds=20))
        self.assertEqual(payload, {"brightness": 102})
        self.assertEqual(planner.cycle_timeline(settings, before_jump)[2], (at.astimezone(UTC), 3660))

    def test_entire_window_in_gap_resolves_to_off(self):
        zone = ZoneInfo("America/New_York")
        settings = Settings(start_minute=130, end_minute=160, enabled=True,
                            duration_minutes=0, steps=1)
        at, payload = next_event(settings, datetime(2026, 3, 8, 1, 50, tzinfo=zone))
        self.assertEqual(at.isoformat(), "2026-03-08T03:00:00-04:00")
        self.assertIsNone(payload)

    def test_fall_repeat_runs_once_at_first_fold(self):
        zone = ZoneInfo("America/New_York")
        settings = Settings(start_minute=75, end_minute=150, enabled=True,
                            duration_minutes=0, steps=1)
        first_at, _ = next_event(settings, datetime(2026, 11, 1, 1, 0, tzinfo=zone))
        self.assertEqual(first_at.isoformat(), "2026-11-01T01:15:00-04:00")
        now = datetime(2026, 11, 1, 1, 0, tzinfo=zone, fold=1)
        at, payload = next_event(settings, now)
        self.assertEqual(at.isoformat(), "2026-11-01T02:30:00-05:00")
        self.assertGreater(at.astimezone(UTC) - now.astimezone(UTC), timedelta(0))
        self.assertIsNone(payload)


if __name__ == "__main__":
    unittest.main()
