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
    input_payload: dict | None = None,
) -> dict:
    """Write a new version for a stage. Returns the stored item.

    `input_payload` is the exact input the generator Agent was given — kept
    alongside the artifact (not inside it) so an independent evaluator can
    later check the artifact's claims against what it was actually supposed
    to be grounded in, instead of only seeing the output in isolation.
    """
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
    if input_payload is not None:
        item["input_payload"] = _to_decimal(input_payload)
    _get_table().put_item(Item=item)
    return item


def delete_stage_versions(feature_id: str, stage: str) -> int:
    """Delete every stored version of a stage for a feature.

    Used to clear a stage that hit the LOOP_CAP escalation with no approved
    version — the cap is a hard ceiling on raw attempt count (see
    main.LOOP_CAP), not something that resets on its own, so a human has to
    explicitly decide to clear history before that stage can run again.
    Returns the number of versions deleted.
    """
    resp = _get_table().query(
        KeyConditionExpression=Key("feature_id").eq(feature_id) & Key("stage_version").begins_with(f"{stage}#v"),
    )
    items = resp.get("Items", [])
    for item in items:
        _get_table().delete_item(Key={"feature_id": feature_id, "stage_version": item["stage_version"]})
    return len(items)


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


def set_item_status(
    feature_id: str,
    stage: str,
    version: int,
    list_key: str,
    item_id_field: str,
    item_id: str,
    status: str,
    approved_by: str | None = None,
) -> dict:
    """Mutate one entry of artifact[list_key] where entry[item_id_field] == item_id.

    Used for per-item HITL sign-off on individual Stories/Criteria/Scope
    items, independent of the whole-stage approve/reject in `set_status`.
    Raises ValueError if the version or the item isn't found.
    """
    key = {"feature_id": feature_id, "stage_version": f"{stage}#v{version}"}
    resp = _get_table().get_item(Key=key)
    item = resp.get("Item")
    if item is None:
        raise ValueError(f"No such version: feature_id={feature_id!r} stage={stage!r} v{version}")

    entries = item.get("artifact", {}).get(list_key, [])
    for entry in entries:
        if entry.get(item_id_field) == item_id:
            entry["item_status"] = status
            if approved_by is not None:
                entry["approved_by"] = approved_by
                entry["approved_at"] = int(time.time())
            _get_table().put_item(Item=item)
            return item

    raise ValueError(
        f"No item with {item_id_field}={item_id!r} in {stage}#v{version}'s {list_key!r}"
    )


def lock_scope(feature_id: str, version: int, approved_by: str | None = None) -> dict:
    """Close the Scope stage's Main Decision Gate.

    Any in_scope item not individually marked 'approved' via
    `set_item_status` is moved into out_of_scope — the brief's "unapproved
    items automatically lock into Out-of-Scope lists." Also marks the
    version itself 'approved', closing the gate.
    """
    key = {"feature_id": feature_id, "stage_version": f"scope#v{version}"}
    resp = _get_table().get_item(Key=key)
    item = resp.get("Item")
    if item is None:
        raise ValueError(f"No such scope version: feature_id={feature_id!r} v{version}")

    artifact = item.get("artifact", {})
    in_scope = artifact.get("in_scope", [])
    out_of_scope = list(artifact.get("out_of_scope", []))

    kept, auto_locked = [], []
    for entry in in_scope:
        if entry.get("item_status") == "approved":
            kept.append(entry)
        else:
            entry["item_status"] = "auto_locked_out_of_scope"
            out_of_scope.append(entry.get("item", entry))
            auto_locked.append(entry)

    artifact["in_scope"] = kept
    artifact["out_of_scope"] = out_of_scope
    item["artifact"] = artifact
    item["status"] = "approved"
    item["approved_by"] = approved_by or "unknown"
    item["approved_at"] = int(time.time())
    item["auto_locked_items"] = auto_locked
    _get_table().put_item(Item=item)
    return item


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


# --- Conversational checkpoints -------------------------------------------
#
# A conversation is talk, not yet a deliverable: it lives under its own
# sort-key family ("{stage}#conv{n}" for the thread marker, "{stage}#conv{n}
# #turn#{t}" for each turn) so it never collides with or is mistaken for a
# real artifact version ("{stage}#v{n}"). Nothing here is overwritten —
# going "back" in a conversation just means reading an earlier turn, the
# same append-only pattern as artifact versioning above.


def start_conversation(feature_id: str, stage: str, seed_context: dict | None = None) -> int:
    """Open a new discussion thread for a stage, before any artifact exists for it."""
    resp = _get_table().query(
        KeyConditionExpression=Key("feature_id").eq(feature_id) & Key("stage_version").begins_with(f"{stage}#conv"),
    )
    conv_numbers = [
        int(item["stage_version"].split(f"{stage}#conv", 1)[1].split("#")[0])
        for item in resp.get("Items", [])
    ]
    conv_number = (max(conv_numbers) + 1) if conv_numbers else 1
    item = {
        "feature_id": feature_id,
        "stage_version": f"{stage}#conv{conv_number}",
        "stage": stage,
        "conv_number": conv_number,
        "status": "open",
        "created_at": int(time.time()),
    }
    if seed_context is not None:
        item["seed_context"] = _to_decimal(seed_context)
    _get_table().put_item(Item=item)
    return conv_number


def get_conversation(feature_id: str, stage: str, conv_number: int) -> dict | None:
    resp = _get_table().get_item(Key={"feature_id": feature_id, "stage_version": f"{stage}#conv{conv_number}"})
    return resp.get("Item")


def list_turns(feature_id: str, stage: str, conv_number: int) -> list:
    resp = _get_table().query(
        KeyConditionExpression=Key("feature_id").eq(feature_id)
        & Key("stage_version").begins_with(f"{stage}#conv{conv_number}#turn#"),
        ScanIndexForward=True,
    )
    return resp.get("Items", [])


def add_turn(
    feature_id: str,
    stage: str,
    conv_number: int,
    speaker: str,
    content: str,
    reasoning: str | None = None,
    options: list | None = None,
) -> dict:
    """Append one turn ('human' or 'agent') to a conversation thread.

    Agent turns carry 'reasoning' as a field separate from 'content' (the
    answer) so a human sees *why* something is suggested, not just what —
    the "thinking clarity" this checkpoint type is for.
    """
    turn_number = len(list_turns(feature_id, stage, conv_number)) + 1
    item = {
        "feature_id": feature_id,
        "stage_version": f"{stage}#conv{conv_number}#turn#{turn_number:04d}",
        "stage": stage,
        "conv_number": conv_number,
        "turn_number": turn_number,
        "speaker": speaker,
        "content": content,
        "created_at": int(time.time()),
    }
    if reasoning is not None:
        item["reasoning"] = reasoning
    if options is not None:
        item["options"] = _to_decimal(options)
    _get_table().put_item(Item=item)
    return item


def finalize_conversation(
    feature_id: str,
    stage: str,
    conv_number: int,
    artifact: dict,
    approved_by: str | None = None,
) -> dict:
    """Close a conversation by writing its agreed-upon result as a real,
    approved stage artifact version — deterministic code closing the gate,
    not the LLM deciding it's done. The new version links back to the
    conversation that produced it so the discussion stays attached to the
    record, and the thread itself is marked 'finalized' so it can't be
    added to after the fact.
    """
    iteration = len(list_versions(feature_id, stage)) + 1
    version_item = put_version(feature_id, stage, artifact, status="approved", iteration=iteration)
    version = version_item["version"]
    _get_table().update_item(
        Key={"feature_id": feature_id, "stage_version": version_item["stage_version"]},
        UpdateExpression="SET source_conversation = :conv, approved_by = :by, approved_at = :at",
        ExpressionAttributeValues={
            ":conv": conv_number,
            ":by": approved_by or "unknown",
            ":at": int(time.time()),
        },
    )
    _get_table().update_item(
        Key={"feature_id": feature_id, "stage_version": f"{stage}#conv{conv_number}"},
        UpdateExpression="SET #s = :status, finalized_version = :v",
        ExpressionAttributeNames={"#s": "status"},
        ExpressionAttributeValues={":status": "finalized", ":v": version},
    )
    version_item["source_conversation"] = conv_number
    version_item["approved_by"] = approved_by or "unknown"
    return version_item
