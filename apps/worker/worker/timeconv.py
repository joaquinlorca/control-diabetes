"""CareLink local timestamps -> UTC (ADR-0017).

CareLink sends `YYYY-MM-DDTHH:MM:SS` without an offset. We localize with the
profile timezone and walk each series in arrival (chronological) order:

- repeated hour (DST end): pick the earliest UTC candidate that is not before
  the previous reading and not before the window's lower bound;
- non-existent hour (DST start): drop the reading (counted as skipped);
- explicit offset or `Z`: respected as-is.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

# /display/message returns ~24 h; allow some slack before "now".
WINDOW = timedelta(hours=24, minutes=15)


def parse_naive_or_aware(value: str) -> datetime | None:
    if not isinstance(value, str) or len(value) < 19:
        return None
    text = value.strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        return datetime.fromisoformat(text)
    except ValueError:
        return None


def _candidates(local: datetime, tz: ZoneInfo) -> list[datetime]:
    """UTC instants whose wall time in tz equals `local` (0, 1 or 2 of them)."""
    out: list[datetime] = []
    for fold in (0, 1):
        aware = local.replace(tzinfo=tz, fold=fold)
        utc = aware.astimezone(UTC)
        back = utc.astimezone(tz).replace(tzinfo=None)
        if back == local and utc not in out:
            out.append(utc)
    return sorted(out)


class SeriesConverter:
    """Converts one chronological series. Use a new instance per series."""

    def __init__(self, tz: ZoneInfo, server_now: datetime | None = None) -> None:
        self._tz = tz
        self._last: datetime | None = None
        self._lower = server_now - WINDOW if server_now is not None else None
        self.skipped = 0

    def to_utc(self, value: str) -> datetime | None:
        parsed = parse_naive_or_aware(value)
        if parsed is None:
            self.skipped += 1
            return None
        if parsed.tzinfo is not None:
            result = parsed.astimezone(UTC)
        else:
            candidates = _candidates(parsed, self._tz)
            if not candidates:  # non-existent local time
                self.skipped += 1
                return None
            floor = max((d for d in (self._last, self._lower) if d is not None), default=None)
            viable = [c for c in candidates if floor is None or c >= floor]
            result = viable[0] if viable else candidates[-1]
        if self._last is None or result > self._last:
            self._last = result
        return result


def implied_offset_mismatch(
    local_value: str | None, server_epoch_ms: int | float | None, tz: ZoneInfo, tolerance_min: int = 15
) -> bool:
    """Cross-check: phone wall time vs server epoch for the same event.

    True when the offset implied by CareLink differs from the profile timezone
    by more than `tolerance_min` minutes. False when data is missing.
    """
    parsed = parse_naive_or_aware(local_value) if isinstance(local_value, str) else None
    if parsed is None or parsed.tzinfo is not None or not isinstance(server_epoch_ms, (int, float)):
        return False
    if server_epoch_ms <= 0:
        return False
    utc = datetime.fromtimestamp(server_epoch_ms / 1000, tz=UTC)
    implied = parsed - utc.replace(tzinfo=None)
    expected = utc.astimezone(tz).utcoffset() or timedelta(0)
    return abs(implied - expected) > timedelta(minutes=tolerance_min)


def epoch_ms_to_utc(value: object) -> datetime | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value <= 0:
        return None
    try:
        return datetime.fromtimestamp(value / 1000, tz=UTC)
    except (OverflowError, OSError, ValueError):
        return None
