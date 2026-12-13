"""/display/message payload -> typed rows (ADR-0003, ADR-0009, ADR-0015, ADR-0017).

Keeps only what the product needs. Names, serial numbers and the raw JSON are
dropped here and never persisted (CLAUDE.md principle 5).
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import datetime
from decimal import Decimal, InvalidOperation
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from pydantic import ValidationError

from worker.models import (
    CarelinkMetricSnapshotRow,
    DeviceEventRow,
    GlucoseReadingRow,
    InsulinEventRow,
    MealMarkerRow,
    PumpStatusSnapshotRow,
)
from worker.timeconv import SeriesConverter, epoch_ms_to_utc, implied_offset_mismatch

_ENUM_RE = re.compile(r"^[A-Z0-9_]{1,64}$")
DEVICE_EVENT_KINDS = {
    "LOW_GLUCOSE_SUSPENDED": "low_glucose_suspend",
    "AUTO_MODE_STATUS": "auto_mode_status",
    "CALIBRATION": "calibration",
}


@dataclass
class Normalized:
    glucose: list[GlucoseReadingRow] = field(default_factory=list)
    insulin: list[InsulinEventRow] = field(default_factory=list)
    meals: list[MealMarkerRow] = field(default_factory=list)
    device_events: list[DeviceEventRow] = field(default_factory=list)
    snapshot: PumpStatusSnapshotRow | None = None
    metrics: CarelinkMetricSnapshotRow | None = None
    skipped: int = 0
    clock_offset_mismatch: bool = False

    @property
    def event_count(self) -> int:
        return len(self.insulin) + len(self.meals) + len(self.device_events)


def _enum(value: Any) -> str | None:
    return value if isinstance(value, str) and _ENUM_RE.match(value) else None


def _decimal(value: Any) -> Decimal | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        d = Decimal(str(value))
    except (InvalidOperation, ValueError):
        return None
    return d if d.is_finite() else None


def _int(value: Any) -> int | None:
    d = _decimal(value)
    return int(d) if d is not None and d == d.to_integral_value() else None


def _pct(value: Any) -> int | None:
    v = _int(value)
    return v if v is not None and 0 <= v <= 100 else None


def _bool(value: Any) -> bool | None:
    return value if isinstance(value, bool) else None


def _sg(value: Any) -> int | None:
    v = _int(value)
    return v if v is not None and 40 <= v <= 400 else None


def _non_negative(value: Decimal | None) -> Decimal | None:
    return value if value is not None and value >= 0 else None


def normalize(payload: dict[str, Any], user_id: UUID, tz: ZoneInfo, captured_at: datetime) -> Normalized:
    pd = payload.get("patientData")
    if not isinstance(pd, dict):
        pd = payload  # some regions return the patient data at the top level
    out = Normalized()
    server_now = epoch_ms_to_utc(pd.get("currentServerTime")) or captured_at

    # -- glucose (sgs[]) ----------------------------------------------------------
    conv = SeriesConverter(tz, server_now)
    seen_ts: set[datetime] = set()
    for item in pd.get("sgs") or []:
        if not isinstance(item, dict):
            continue
        mg = _sg(item.get("sg"))
        if mg is None:  # 0 / missing while warming up or with sensor errors
            out.skipped += 1
            continue
        ts = conv.to_utc(item.get("timestamp", ""))
        if ts is None or ts in seen_ts:
            continue
        seen_ts.add(ts)
        out.glucose.append(
            GlucoseReadingRow(user_id=user_id, ts=ts, mg_dl=mg, sensor_state=_enum(item.get("sensorState")))
        )
    out.skipped += conv.skipped

    # -- markers[] -----------------------------------------------------------------
    mconv = SeriesConverter(tz, server_now)
    for marker in pd.get("markers") or []:
        if not isinstance(marker, dict):
            continue
        mtype = marker.get("type")
        if mtype not in ("AUTO_BASAL_DELIVERY", "INSULIN", "MEAL", *DEVICE_EVENT_KINDS):
            continue
        ts = mconv.to_utc(marker.get("timestamp", ""))
        if ts is None:
            continue
        data = marker.get("data")
        values = data.get("dataValues") if isinstance(data, dict) else None
        values = values if isinstance(values, dict) else {}
        try:
            row = _marker_row(mtype, values, user_id, ts)
        except ValidationError:
            row = None
        if row is None:
            out.skipped += 1
            continue
        if isinstance(row, InsulinEventRow):
            out.insulin.append(row)
        elif isinstance(row, MealMarkerRow):
            out.meals.append(row)
        else:
            out.device_events.append(row)
    out.skipped += mconv.skipped
    out.insulin = list({(r.ts, r.kind): r for r in out.insulin}.values())
    out.meals = list({r.ts: r for r in out.meals}.values())
    out.device_events = list({(r.ts, r.kind): r for r in out.device_events}.values())

    # -- snapshot -----------------------------------------------------------------------
    out.snapshot = _snapshot(pd, user_id, tz, captured_at, server_now)

    # -- CareLink's own 24 h metrics (ADR-0015) ------------------------------------------
    if out.glucose:
        avg = _int(pd.get("averageSG"))
        try:
            out.metrics = CarelinkMetricSnapshotRow(
                user_id=user_id,
                captured_at=captured_at,
                time_in_range_pct=_pct_decimal(pd.get("timeInRange")),
                average_sg=avg if avg is not None and 0 < avg <= 600 else None,
                below_pct=_pct_decimal(pd.get("belowHypoLimit")),
                above_pct=_pct_decimal(pd.get("aboveHyperLimit")),
            )
        except ValidationError:
            out.metrics = None

    out.clock_offset_mismatch = implied_offset_mismatch(
        pd.get("lastConduitDateTime"), pd.get("lastConduitUpdateServerDateTime"), tz
    )
    return out


def _obj(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _pct_decimal(value: Any) -> Decimal | None:
    d = _decimal(value)
    return d if d is not None and 0 <= d <= 100 else None


def _marker_row(
    mtype: str, values: dict[str, Any], user_id: UUID, ts: datetime
) -> InsulinEventRow | MealMarkerRow | DeviceEventRow | None:
    if mtype == "AUTO_BASAL_DELIVERY":
        units = _non_negative(_decimal(values.get("bolusAmount")))
        if units is None:
            return None
        return InsulinEventRow(user_id=user_id, ts=ts, kind="auto_basal", units=units)
    if mtype == "INSULIN":
        activation = _enum(values.get("activationType"))
        delivered = _non_negative(_decimal(values.get("deliveredFastAmount")))
        if delivered is None:
            return None
        kind = "auto_correction" if activation == "AUTOCORRECTION" else "manual_bolus"
        return InsulinEventRow(
            user_id=user_id,
            ts=ts,
            kind=kind,
            units=delivered,
            programmed_units=_non_negative(_decimal(values.get("programmedFastAmount"))),
            activation_type=activation,
            completed=_bool(values.get("completed")),
        )
    if mtype == "MEAL":
        carbs = _int(values.get("amount"))
        if carbs is None:
            return None
        return MealMarkerRow(user_id=user_id, ts=ts, carbs_g=carbs)
    kind = DEVICE_EVENT_KINDS[mtype]
    return DeviceEventRow(
        user_id=user_id,
        ts=ts,
        kind=kind,
        suspended=_bool(values.get("deliverySuspended")) if kind == "low_glucose_suspend" else None,
    )


def _snapshot(
    pd: dict[str, Any], user_id: UUID, tz: ZoneInfo, captured_at: datetime, server_now: datetime
) -> PumpStatusSnapshotRow | None:
    last_sg = _obj(pd.get("lastSG"))
    algo = _obj(pd.get("therapyAlgorithmState"))
    active = _obj(pd.get("activeInsulin"))
    mg = _sg(last_sg.get("sg"))
    last_sg_at = SeriesConverter(tz, server_now).to_utc(last_sg.get("timestamp", "")) if mg else None
    # ⚠️ Not verified: whether sensorDurationMinutes is the total remaining time
    # or only the minutes part next to sensorDurationHours. We prefer hours*60
    # when both exist and minutes < 60.
    hours, minutes = _int(pd.get("sensorDurationHours")), _int(pd.get("sensorDurationMinutes"))
    if hours is not None and minutes is not None and 0 <= minutes < 60:
        remaining: int | None = hours * 60 + minutes
    else:
        remaining = minutes if minutes is not None else (hours * 60 if hours is not None else None)
    if remaining is not None and remaining < 0:
        remaining = None
    active_units = _decimal(active.get("amount"))
    try:
        return PumpStatusSnapshotRow(
            user_id=user_id,
            captured_at=captured_at,
            device_data_at=epoch_ms_to_utc(pd.get("lastMedicalDeviceDataUpdateServerTime")),
            last_sg_mg_dl=mg,
            last_sg_at=last_sg_at,
            last_sg_trend=_enum(pd.get("lastSGTrend")),
            active_insulin_units=active_units if active_units is not None and 0 <= active_units <= 100 else None,
            shield_state=_enum(algo.get("autoModeShieldState")),
            readiness_state=_enum(algo.get("autoModeReadinessState")),
            sensor_state=_enum(pd.get("sensorState")),
            sensor_remaining_min=remaining,
            reservoir_units=_non_negative(_decimal(pd.get("reservoirRemainingUnits"))),
            reservoir_pct=_pct(pd.get("reservoirLevelPercent")),
            pump_battery_pct=_pct(pd.get("pumpBatteryLevelPercent")),
            pump_suspended=_bool(pd.get("pumpSuspended")),
            pump_comm_ok=_bool(pd.get("pumpCommunicationState")),
            conduit_battery_pct=_pct(pd.get("conduitBatteryLevel")),
            conduit_in_range=_bool(pd.get("conduitInRange")),
        )
    except ValidationError:
        return None
