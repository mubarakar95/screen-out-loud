"""Saves a tester's verdict on one description. No pictures, and no words from the meeting unless the tester agrees."""
import base64
import hmac
import json
import os
import time
import uuid

import boto3

VERDICTS = {"useful", "not_useful", "wrong"}
SOURCES = {"text", "picture", "camera"}
MAX_BODY = 2000
table = None


def answer(code, **body):
    return {"statusCode": code, "headers": {"content-type": "application/json"}, "body": json.dumps(body)}


def handler(event, _context):
    global table
    if event.get("requestContext", {}).get("http", {}).get("method") != "POST":
        return answer(405, error="Send a POST.")
    given = (event.get("headers") or {}).get("x-tester-key", "")
    if not hmac.compare_digest(given.encode(), os.environ["TESTER_KEY"].encode()):
        return answer(401, error="The tester key is wrong.")
    raw = event.get("body") or ""
    if len(raw) > MAX_BODY:
        return answer(413, error="That is too long.")
    try:
        body = json.loads(base64.b64decode(raw) if event.get("isBase64Encoded") else raw)
        verdict, source = body["verdict"], body["source"]
    except (ValueError, KeyError, TypeError):
        return answer(400, error="Send a verdict and a source.")
    if verdict not in VERDICTS or source not in SOURCES:
        return answer(400, error="That verdict or source isn't known.")
    item = {"id": str(uuid.uuid4()), "at": int(time.time()), "verdict": verdict, "source": source,
            "expires": int(time.time()) + 180 * 86400}
    if body.get("may_keep_words") is True and isinstance(body.get("words"), str):
        item["words"] = body["words"][:500]
    if table is None:
        table = boto3.resource("dynamodb").Table(os.environ["TABLE"])
    table.put_item(Item=item)
    return answer(201, id=item["id"])
