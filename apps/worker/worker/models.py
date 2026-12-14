"""Rows written by the worker. Must match packages/db migrations (contract test)."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import ClassVar, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

MARKER_TS_TOLERANCE_S = 30

EnumCode = Field(default=None, pattern=r"^[A-Z0-9_]{1,64}$")


class Row(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")
    table: ClassVar[str]
    conflict: ClassVar[tuple[str, ...]]
    # CareLink marker timestamps drift by 1-2 s between payloads (same event,
    # different `ts`). When > 0, an existing row with the same key except `ts`
    # within this many seconds is the same event: it is updated, not duplicated.
    ts_tolerance_s: ClassVar[int] = 0


class GlucoseReadingRow(Row):
    table = "public.glucose_readings"
    conflict = ("user_id", "ts")
    user_id: UUID
    ts: datetime
    mg_dl: int = Field(ge=40, le=400)
    sensor_state: str | None = EnumCode


class InsulinEventRow(Row):
    table = "public.insulin_events"
    conflict = ("user_id", "ts", "kind")
    ts_tolerance_s = MARKER_TS_TOLERANCE_S
    user_id: UUID
    ts: datetime
    kind: Literal["auto_basal", "auto_correction", "manual_bolus"]
    units: Decimal = Field(ge=0, le=100)
    programmed_units: Decimal | None = Field(default=None, ge=0, le=100)
    activation_type: str | None = EnumCode
    completed: bool | None = None


class MealMarkerRow(Row):
    table = "public.meal_markers"
    conflict = ("user_id", "ts")
    ts_tolerance_s = MARKER_TS_TOLERANCE_S
    user_id: UUID
    ts: datetime
    carbs_g: int = Field(ge=0, le=1000)


class DeviceEventRow(Row):
    table = "public.device_events"
    conflict = ("user_id", "ts", "kind")
    ts_tolerance_s = MARKER_TS_TOLERANCE_S
    user_id: UUID
    ts: datetime
    kind: Literal["low_glucose_suspend", "auto_mode_status", "calibration"]
    suspended: bool | None = None


class PumpStatusSnapshotRow(Row):
    table = "public.pump_status_snapshots"
    conflict = ("user_id", "captured_at")
    user_id: UUID
    captured_at: datetime
    device_data_at: datetime | None = None
    last_sg_mg_dl: int | None = Field(default=None, ge=40, le=400)
    last_sg_at: datetime | None = None
    last_sg_trend: str | None = EnumCode
    active_insulin_units: Decimal | None = Field(default=None, ge=0, le=100)
    shield_state: str | None = EnumCode
    readiness_state: str | None = EnumCode
    sensor_state: str | None = EnumCode
    sensor_remaining_min: int | None = Field(default=None, ge=0)
    reservoir_units: Decimal | None = Field(default=None, ge=0)
    reservoir_pct: int | None = Field(default=None, ge=0, le=100)
    pump_battery_pct: int | None = Field(default=None, ge=0, le=100)
    pump_suspended: bool | None = None
    pump_comm_ok: bool | None = None
    conduit_battery_pct: int | None = Field(default=None, ge=0, le=100)
    conduit_in_range: bool | None = None


class CarelinkMetricSnapshotRow(Row):
    table = "public.carelink_metric_snapshots"
    conflict = ("user_id", "captured_at")
    user_id: UUID
    captured_at: datetime
    time_in_range_pct: Decimal | None = Field(default=None, ge=0, le=100)
    average_sg: int | None = Field(default=None, ge=0, le=600)
    below_pct: Decimal | None = Field(default=None, ge=0, le=100)
    above_pct: Decimal | None = Field(default=None, ge=0, le=100)
    source: Literal["carelink"] = "carelink"


ALL_ROW_MODELS: tuple[type[Row], ...] = (
    GlucoseReadingRow,
    InsulinEventRow,
    MealMarkerRow,
    DeviceEventRow,
    PumpStatusSnapshotRow,
    CarelinkMetricSnapshotRow,
)
