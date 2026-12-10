"""DynamoDB-backed, versioned storage for pipeline stage artifacts.

Table: loopcore-pipeline-state
  Partition key: feature_id (str)
  Sort key:      stage_version (str), e.g. "scope#v1", "scope#v2"

Every write creates a new version rather than overwriting one, so the full
history of a stage (including rejected/superseded attempts) stays queryable
for the traceability matrix.
"""

import os
import time
from decimal import Decimal

import boto3
from boto3.dynamodb.conditions import Key

TABLE_NAME = os.environ.get("PIPELINE_TABLE_NAME", "loopcore-pipeline-state")

_table = None


def _get_table():
    global _table
    if _table is None:
        _table = boto3.resource("dynamodb").Table(TABLE_NAME)
    return _table


def _to_decimal(obj):
    if isinstance(obj, float):
        return Decimal(str(obj))
    if isinstance(obj, dict):
        return {k: _to_decimal(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_to_decimal(v) for v in obj]
    return obj


def latest_version(feature_id: str, stage: str) -> dict | None:
    """Return the most recent item for this stage, or None if the stage has no versions yet."""
    resp = _get_table().query(
        KeyConditionExpression=Key("feature_id").eq(feature_id) & Key("stage_version").begins_with(f"{stage}#v"),
        ScanIndexForward=False,
        Limit=1,
    )
    items = resp.get("Items", [])
    return items[0] if items else None


def latest_approved_version(feature_id: str, stage: str) -> dict | None:
    """Return the most recent item for this stage with status == 'approved'."""
    resp = _get_table().query(
        KeyConditionExpression=Key("feature_id").eq(feature_id) & Key("stage_version").begins_with(f"{stage}#v"),
        ScanIndexForward=False,
    )
    for item in resp.get("Items", []):
        if item.get("status") == "approved":
            return item
    return None


def next_version_number(feature_id: str, stage: str) -> int:
    latest = latest_version(feature_id, stage)
    if latest is None:
        return 1
    return int(latest["version"]) + 1


def put_version(
    feature_id: str,
    stage: str,
    artifact: dict,
    status: str = "awaiting_approval",
    iteration: int = 1,
) -> dict:
    """Write a new version for a stage. Returns the stored item."""
    version = next_version_number(feature_id, stage)
    item = {
        "feature_id": feature_id,
        "stage_version": f"{stage}#v{version}",
        "stage": stage,
        "version": version,
        "status": status,
        "iteration": iteration,
        "artifact": _to_decimal(artifact),
        "created_at": int(time.time()),
    }
    _get_table().put_item(Item=item)
    return item


def set_status(feature_id: str, stage: str, version: int, status: str, approved_by: str | None = None) -> None:
    update_expr = "SET #s = :status"
    expr_values = {":status": status}
    expr_names = {"#s": "status"}
    if approved_by is not None:
        update_expr += ", approved_by = :approved_by, approved_at = :approved_at"
        expr_values[":approved_by"] = approved_by
        expr_values[":approved_at"] = int(time.time())
    _get_table().update_item(
        Key={"feature_id": feature_id, "stage_version": f"{stage}#v{version}"},
        UpdateExpression=update_expr,
        ExpressionAttributeNames=expr_names,
        ExpressionAttributeValues=expr_values,
    )


def list_versions(feature_id: str, stage: str) -> list:
    resp = _get_table().query(
        KeyConditionExpression=Key("feature_id").eq(feature_id) & Key("stage_version").begins_with(f"{stage}#v"),
        ScanIndexForward=True,
    )
    return resp.get("Items", [])


def get_full_state(feature_id: str) -> list:
    """All stage versions for a feature, in insertion order — used by the dashboard."""
    resp = _get_table().query(KeyConditionExpression=Key("feature_id").eq(feature_id))
    return resp.get("Items", [])
