"""Pure wall-clock scheduling and light service payloads for Light Ramps."""

from collections.abc import Iterator, Mapping
from dataclasses import asdict, dataclass, fields
from datetime import date, datetime, time, timedelta, timezone, tzinfo
from fractions import Fraction
from typing import Literal

_MINUTES_PER_DAY = 24 * 60
_MAX_STEPS = 60
_UTC = timezone.utc

RGB = tuple[int, int, int]
Curve = Literal["linear", "smooth", "gentle", "quick"]
Mode = Literal["brightness", "temperature", "rgb"]
Payload = dict[str, int | RGB]


def _integer(name: str, value: object, minimum: int, maximum: int | None = None) -> None:
    if type(value) is not int:
        raise ValueError(f"{name} must be an integer")
    if value < minimum or (maximum is not None and value > maximum):
        bounds = f"{minimum}..{maximum}" if maximum is not None else f">= {minimum}"
        raise ValueError(f"{name} must be {bounds}")


def max_steps_for_duration(duration_minutes: int) -> int:
    """Validate the duration and cap steps at two per minute (one with no ramp)."""
    _integer("duration_minutes", duration_minutes, 0, 120)
    if duration_minutes > 15 and duration_minutes % 5:
        raise ValueError("duration_minutes must be 0..15 or a multiple of 5 through 120")
    return min(_MAX_STEPS, 2 * duration_minutes) if duration_minutes else 1


@dataclass(frozen=True)
class Settings:
    """One daily window, with minutes measured from local midnight."""

    start_minute: int = 9 * 60
    end_minute: int = 17 * 60
    duration_minutes: int = 60
    steps: int = 6
    brightness: int = 40
    curve: Curve = "linear"
    enabled: bool = False
    mode: Mode = "brightness"
    start_kelvin: int | None = None
    end_kelvin: int | None = None
    start_rgb: RGB | None = None
    end_rgb: RGB | None = None

    def __post_init__(self) -> None:
        _integer("start_minute", self.start_minute, 0, _MINUTES_PER_DAY - 1)
        _integer("end_minute", self.end_minute, 0, _MINUTES_PER_DAY - 1)
        _integer("steps", self.steps, 1, max_steps_for_duration(self.duration_minutes))
        _integer("brightness", self.brightness, 1, 100)
        if not isinstance(self.curve, str) or self.curve not in (
            "linear", "smooth", "gentle", "quick"
        ):
            raise ValueError("unknown curve")
        if type(self.enabled) is not bool:
            raise ValueError("enabled must be a boolean")
        if not isinstance(self.mode, str) or self.mode not in ("brightness", "temperature", "rgb"):
            raise ValueError("unknown mode")
        if self.start_minute == self.end_minute:
            raise ValueError("start_minute and end_minute must differ")
        if self._window_minutes < 2 * self.duration_minutes:
            raise ValueError("ramps overlap inside the schedule window")

        for name in ("start_kelvin", "end_kelvin"):
            value = getattr(self, name)
            if value is not None:
                _integer(name, value, 1)
        for name in ("start_rgb", "end_rgb"):
            rgb = getattr(self, name)
            if rgb is None:
                continue
            if not isinstance(rgb, (list, tuple)) or len(rgb) != 3:
                raise ValueError(f"{name} must contain three channels")
            for channel in rgb:
                _integer(name, channel, 0, 255)
            # Lists from JSON must not make a frozen Settings mutable.
            object.__setattr__(self, name, tuple(rgb))
        if self.mode == "temperature" and (
            self.start_kelvin is None or self.end_kelvin is None
        ):
            raise ValueError("temperature mode requires both Kelvin endpoints")
        if self.mode == "rgb" and (self.start_rgb is None or self.end_rgb is None):
            raise ValueError("rgb mode requires both RGB endpoints")

    @property
    def _window_minutes(self) -> int:
        return (self.end_minute - self.start_minute) % _MINUTES_PER_DAY

    @classmethod
    def from_dict(cls, mapping: Mapping[str, object]) -> "Settings":
        """Read settings, defaulting omitted fields and rejecting unknown keys."""
        if not isinstance(mapping, Mapping):
            raise ValueError("settings must be a mapping")
        names = {field.name for field in fields(cls)}
        for name in mapping:
            if name not in names:
                raise ValueError(f"unknown setting: {name!r}")
        return cls(**dict(mapping))

    @classmethod
    def from_storage(cls, mapping: Mapping[str, object]) -> "Settings":
        """Read a saved profile, clamping counts previously allowed up to 60."""
        if not isinstance(mapping, Mapping):
            raise ValueError("settings must be a mapping")
        data = dict(mapping)
        maximum = max_steps_for_duration(data.get("duration_minutes", cls.duration_minutes))
        steps = data.get("steps", cls.steps)
        _integer("steps", steps, 1, _MAX_STEPS)
        if steps > maximum:
            data["steps"] = maximum
        return cls.from_dict(data)

    def to_dict(self) -> dict[str, object]:
        """Return a JSON-friendly copy of the settings."""
        result = asdict(self)
        for name in ("start_rgb", "end_rgb"):
            if result[name] is not None:
                result[name] = list(result[name])
        return result


def _eased(curve: Curve, progress: float) -> float:
    if curve == "smooth":
        return progress * progress * (3 - 2 * progress)
    if curve == "gentle":
        return progress * progress
    if curve == "quick":
        return 1 - (1 - progress) ** 2
    return progress


def _interpolate(start: int, end: int, progress: Fraction | int) -> int:
    return round(start + (end - start) * progress)


def _payload(settings: Settings, level: float, color: Fraction | int) -> Payload:
    payload: Payload = {"brightness": max(1, round(255 * settings.brightness / 100 * level))}
    if settings.mode == "temperature":
        assert settings.start_kelvin is not None and settings.end_kelvin is not None
        payload["color_temp_kelvin"] = _interpolate(
            settings.start_kelvin, settings.end_kelvin, color
        )
    elif settings.mode == "rgb":
        assert settings.start_rgb is not None and settings.end_rgb is not None
        r0, g0, b0 = settings.start_rgb
        r1, g1, b1 = settings.end_rgb
        payload["rgb_color"] = (
            _interpolate(r0, r1, color),
            _interpolate(g0, g1, color),
            _interpolate(b0, b1, color),
        )
    return payload


def cycle(settings: Settings) -> list[tuple[float, Payload | None]]:
    """Plan one cycle in local seconds from start, independent of enabled state.

    Steps are at least 30 nominal seconds apart, including the final off.
    Mapping the plan onto a DST gap can shorten actual elapsed intervals.
    """
    duration = 60 * settings.duration_minutes
    end = 60 * settings._window_minutes
    steps = settings.steps
    if duration == 0 or steps == 1:
        return [(0, _payload(settings, 1, 1)), (end, None)]

    levels = [
        _payload(settings, _eased(settings.curve, (i + 1) / steps), Fraction(i, steps - 1))
        for i in range(steps)
    ]
    events: list[tuple[float, Payload | None]] = [
        (duration * i / (steps - 1), payload) for i, payload in enumerate(levels)
    ]
    for i, payload in enumerate(reversed(levels)):
        # Reserve one interval for the last lit level before the explicit off.
        offset = end - duration + duration * i / steps
        # With no plateau, the ramp-up target is also the first down step.
        if offset != events[-1][0]:
            events.append((offset, payload.copy()))
    events.append((end, None))
    return events


def _wall_to_utc(wall: datetime, tz: tzinfo) -> datetime:
    """Choose the first occurrence of a repeat; clamp gaps to their end."""
    first, second = sorted(
        wall.replace(tzinfo=tz, fold=fold).astimezone(_UTC) for fold in (0, 1)
    )
    for candidate in (first, second):
        if candidate.astimezone(tz).replace(tzinfo=None) == wall:
            return candidate

    # A nonexistent wall time's two fold projections straddle the jump.
    # Clamping all such times to the same instant prevents an event later in
    # the plan from overtaking earlier events inside the gap.
    while second - first > timedelta.resolution:
        middle = first + (second - first) // 2
        if middle.astimezone(tz).replace(tzinfo=None) < wall:
            first = middle
        else:
            second = middle
    return second


def windows_conflict(first: Settings, second: Settings) -> bool:
    """Check inclusive daily wall-clock intervals, including across midnight."""
    if not first.enabled or not second.enabled:
        return False
    first_end = first.start_minute + first._window_minutes
    for shift in (-_MINUTES_PER_DAY, 0, _MINUTES_PER_DAY):
        start = second.start_minute + shift
        if start <= first_end and first.start_minute <= start + second._window_minutes:
            return True
    return False


def _cycle_start(settings: Settings, day: date) -> datetime:
    return datetime.combine(day, time()) + timedelta(minutes=settings.start_minute)


def _mapped_cycle(
    events: list[tuple[float, Payload | None]], start: datetime, tz: tzinfo
) -> Iterator[tuple[datetime, float, Payload | None]]:
    """Map nominal wall offsets to UTC in planner order."""
    for offset, payload in events:
        yield _wall_to_utc(start + timedelta(seconds=offset), tz), offset, payload


def _lit_window(
    settings: Settings, now: datetime
) -> tuple[datetime, datetime, datetime] | None:
    """Find the nominal wall start and mapped UTC bounds of a lit cycle."""
    if not settings.enabled:
        return None
    tz = now.tzinfo
    if tz is None or now.utcoffset() is None:
        raise ValueError("now must be timezone-aware")
    now_utc = now.astimezone(_UTC)
    duration = timedelta(minutes=settings._window_minutes)
    day = now.date() - timedelta(days=1)
    while True:
        start = _cycle_start(settings, day)
        start_utc, end_utc = _wall_to_utc(start, tz), _wall_to_utc(start + duration, tz)
        # A cycle entirely inside a gap emits only off, never a lit window.
        if start_utc < end_utc and now_utc < end_utc:
            return start, start_utc, end_utc
        day += timedelta(days=1)


def cycle_window(settings: Settings, now: datetime) -> tuple[datetime, datetime] | None:
    """Return the active [start, off) interval in UTC, or the next lit interval."""
    window = _lit_window(settings, now)
    return None if window is None else (window[1], window[2])


def cycle_timeline(settings: Settings, now: datetime) -> list[tuple[datetime, float]] | None:
    """Return UTC event times and nominal wall offsets for the active or next lit cycle."""
    window = _lit_window(settings, now)
    if window is None:
        return None
    tz = now.tzinfo
    assert tz is not None
    # Replacing a value keeps its UTC position but selects the last planned
    # offset at that instant, just as next_event selects the last payload.
    steps = {
        instant: offset for instant, offset, _ in _mapped_cycle(cycle(settings), window[0], tz)
    }
    return list(steps.items())


def is_off_deadline(settings: Settings, local: datetime) -> bool:
    """Check whether an instant is the mapped final off of a daily cycle."""
    tz = local.tzinfo
    assert tz is not None
    if not settings.enabled:
        return False
    instant = local.astimezone(_UTC)
    # A clock jump may land the deadline on the following local calendar day.
    return any(
        instant == _wall_to_utc(
            datetime.combine(local.date() - timedelta(days=offset), time())
            + timedelta(minutes=settings.end_minute),
            tz,
        )
        for offset in (0, 1)
    )


def next_event(settings: Settings, now: datetime) -> tuple[datetime, Payload | None] | None:
    """Find the strictly future event in now's local timezone, without replay.

    Use UTC for ordering and comparisons, since comparisons between datetimes
    that share a tzinfo can ignore the fold. If multiple events collapse into
    the same instant at a clock jump, the latest planned state wins.
    """
    if not settings.enabled:
        return None
    tz = now.tzinfo
    if tz is None or now.utcoffset() is None:
        raise ValueError("now must be timezone-aware")
    now_utc = now.astimezone(_UTC)
    day = now.date() - timedelta(days=1)
    events = cycle(settings)
    selected: tuple[datetime, Payload | None] | None = None
    while True:
        start = _cycle_start(settings, day)
        for instant, _, payload in _mapped_cycle(events, start, tz):
            if instant <= now_utc:
                continue
            if selected is not None and instant > selected[0]:
                return selected[0].astimezone(tz), selected[1]
            selected = instant, payload
        day += timedelta(days=1)
