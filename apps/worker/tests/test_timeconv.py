"""Chile DST (America/Santiago), ADR-0017. Transitions computed with zoneinfo:
- 2026-04-04 24:00 (-03) -> 23:00 (-04): 23:00-23:59 repeats (UTC 02:00-03:59 on 04-05)
- 2026-09-05 24:00 (-04) -> 01:00 (-03): 00:00-00:59 on 09-06 does not exist
"""

from datetime import UTC, datetime, timedelta

from tests.synthetic import SANTIAGO
from worker.timeconv import SeriesConverter, implied_offset_mismatch


def local_series(start_utc: datetime, n: int) -> tuple[list[str], list[datetime]]:
    utcs = [start_utc + timedelta(minutes=5 * i) for i in range(n)]
    return [u.astimezone(SANTIAGO).strftime("%Y-%m-%dT%H:%M:%S") for u in utcs], utcs


def test_plain_summer_offset() -> None:
    conv = SeriesConverter(SANTIAGO)
    assert conv.to_utc("2026-12-13T10:00:00") == datetime(2026, 12, 13, 13, 0, tzinfo=UTC)


def test_fall_back_repeated_hour_is_resolved_in_order() -> None:
    texts, utcs = local_series(datetime(2026, 4, 5, 1, 0, tzinfo=UTC), 48)  # 22:00 -03 .. 01:55 -04
    assert len(set(texts)) == 36  # 12 local strings appear twice
    conv = SeriesConverter(SANTIAGO)
    got = [conv.to_utc(t) for t in texts]
    assert got == utcs
    assert conv.skipped == 0


def test_fall_back_window_starting_inside_second_pass_uses_server_bound() -> None:
    # 24 h window that starts at the SECOND 23:10 (-04): fold=0 would be 1 h too early.
    start = datetime(2026, 4, 5, 3, 10, tzinfo=UTC)
    texts, utcs = local_series(start, 288)
    conv = SeriesConverter(SANTIAGO, server_now=utcs[-1] + timedelta(minutes=2))
    assert [conv.to_utc(t) for t in texts] == utcs


def test_spring_forward_gap_has_no_local_times_and_converts_cleanly() -> None:
    texts, utcs = local_series(datetime(2026, 9, 6, 3, 0, tzinfo=UTC), 36)  # 23:00 -04 .. 01:55 -03
    assert not any(t.startswith("2026-09-06T00:") for t in texts)
    conv = SeriesConverter(SANTIAGO)
    assert [conv.to_utc(t) for t in texts] == utcs


def test_nonexistent_local_time_is_dropped_not_guessed() -> None:
    conv = SeriesConverter(SANTIAGO)
    assert conv.to_utc("2026-09-06T00:30:00") is None
    assert conv.skipped == 1


def test_window_has_23_or_25_local_hours() -> None:
    texts, _ = local_series(datetime(2026, 4, 4, 15, 0, tzinfo=UTC), 288)
    first = datetime.fromisoformat(texts[0])
    last = datetime.fromisoformat(texts[-1])
    assert last - first == timedelta(hours=22, minutes=55)  # 24 h of data, 23 local hours apart


def test_explicit_offset_and_garbage() -> None:
    conv = SeriesConverter(SANTIAGO)
    assert conv.to_utc("2026-12-13T10:00:00Z") == datetime(2026, 12, 13, 10, 0, tzinfo=UTC)
    assert conv.to_utc("not a date") is None


def test_offset_mismatch_detection() -> None:
    utc = datetime(2026, 12, 13, 13, 0, tzinfo=UTC)
    ms = int(utc.timestamp() * 1000)
    assert not implied_offset_mismatch("2026-12-13T10:00:00", ms, SANTIAGO)
    assert implied_offset_mismatch("2026-12-13T09:00:00", ms, SANTIAGO)  # clock 1 h behind
    assert not implied_offset_mismatch(None, ms, SANTIAGO)
