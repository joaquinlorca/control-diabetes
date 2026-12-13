"""SQL <-> pydantic contract (ADR-0003). packages/db/generated/columns.json is
regenerated from the migrations in CI and must be committed up to date."""

import json
import types
import typing
from datetime import datetime
from decimal import Decimal
from pathlib import Path
from uuid import UUID

from worker.models import ALL_ROW_MODELS

COLUMNS = Path(__file__).resolve().parents[3] / "packages" / "db" / "generated" / "columns.json"
PG_TO_PY = {
    "uuid": UUID,
    "timestamptz": datetime,
    "int2": int,
    "int4": int,
    "int8": int,
    "numeric": Decimal,
    "bool": bool,
    "text": str,
}


def load() -> dict[str, dict[str, dict]]:
    tables = json.loads(COLUMNS.read_text())
    return {f"{t['table_schema']}.{t['table_name']}": {c["name"]: c for c in t["columns"]} for t in tables}


def base_type(annotation: object) -> tuple[type, bool]:
    args = typing.get_args(annotation)
    origin = typing.get_origin(annotation)
    if origin in (typing.Union, types.UnionType):
        inner = [a for a in args if a is not type(None)]
        return base_type(inner[0])[0], True
    if origin is typing.Literal:
        return type(args[0]), False
    assert isinstance(annotation, type)
    return annotation, False


def test_models_match_columns() -> None:
    schema = load()
    for model in ALL_ROW_MODELS:
        assert model.table in schema, f"{model.table} missing in migrations"
        columns = schema[model.table]
        for name, info in model.model_fields.items():
            assert name in columns, f"{model.table}.{name} not in the table"
            py, optional = base_type(info.annotation)
            assert PG_TO_PY[columns[name]["type"]] is py, f"{model.table}.{name}: type mismatch"
            if optional:
                assert columns[name]["nullable"], f"{model.table}.{name} is optional in pydantic but NOT NULL"
        for name, col in columns.items():
            if not col["nullable"] and not col["has_default"]:
                assert name in model.model_fields, f"{model.table}.{name} is required but missing in the model"
            if name in model.model_fields and not col["nullable"]:
                _, optional = base_type(model.model_fields[name].annotation)
                assert not optional, f"{model.table}.{name} NOT NULL but optional in pydantic"
