from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import uuid4

from tests.synthetic import SANTIAGO, make_payload
from worker.normalize import normalize

CAPTURED = datetime(2026, 12, 13, 13, 2, tzinfo=UTC)


def run(payload: dict) -> object:
    return normalize(payload, uuid4(), SANTIAGO, CAPTURED)


def test_full_day() -> None:
    out = run(make_payload(datetime(2026, 12, 13, 10, 0)))
    assert len(out.glucose) == 288
    assert out.glucose[-1].ts == datetime(2026, 12, 13, 13, 0, tzinfo=UTC)
    assert {e.kind for e in out.insulin} == {"auto_basal", "manual_bolus", "auto_correction"}
    assert len(out.meals) == 1 and out.meals[0].carbs_g == 45
    assert {e.kind for e in out.device_events} == {"auto_mode_status", "calibration"}
    assert out.snapshot is not None and out.snapshot.active_insulin_units == Decimal("1.234")
    assert out.snapshot.sensor_remaining_min == 100 * 60 + 30
    assert out.metrics is not None and out.metrics.time_in_range_pct == Decimal("71")
    assert out.metrics.source == "carelink"
    assert not out.clock_offset_mismatch


def test_personal_data_is_not_kept() -> None:
    out = run(make_payload(datetime(2026, 12, 13, 10, 0)))
    dumped = repr(out)
    for secret in ("SYNTHETIC-FIRST", "SYNTHETIC-LAST", "SYNTHETIC-SERIAL", "SYNTHETIC-DEVICE", "SYNTHETIC-TZ"):
        assert secret not in dumped


def test_invalid_readings_are_skipped() -> None:
    p = make_payload(datetime(2026, 12, 13, 10, 0), count=3)
    p["patientData"]["sgs"][0]["sg"] = 0
    p["patientData"]["sgs"][1]["sg"] = 999
    out = run(p)
    assert len(out.glucose) == 1 and out.skipped >= 2


def test_dst_day_keeps_every_reading() -> None:
    # Window ending after the 2026-04-04 fall-back: 24 h of data, 288 unique UTC instants.
    end_utc = datetime(2026, 4, 5, 15, 0, tzinfo=UTC)
    p = make_payload(end_utc.astimezone(SANTIAGO).replace(tzinfo=None))
    out = normalize(p, uuid4(), SANTIAGO, end_utc + timedelta(minutes=2))
    ts = [g.ts for g in out.glucose]
    assert len(ts) == 288 == len(set(ts))
    assert ts == sorted(ts)
    assert ts[-1] - ts[0] == timedelta(hours=23, minutes=55)


def test_metrics_only_with_readings() -> None:
    p = make_payload(datetime(2026, 12, 13, 10, 0))
    p["patientData"]["sgs"] = []
    assert run(p).metrics is None
