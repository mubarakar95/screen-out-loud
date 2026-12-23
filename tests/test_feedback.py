import importlib.util
import json
from pathlib import Path

import boto3
import pytest
from moto import mock_aws

FILE = Path(__file__).parent.parent / "infra/aws/lambda/feedback.py"
KEY = "test-key-for-this-file-only"


@pytest.fixture
def send(monkeypatch):
    for k, v in {"TABLE": "t", "TESTER_KEY": KEY, "AWS_DEFAULT_REGION": "me-central-1", "AWS_ACCESS_KEY_ID": "x", "AWS_SECRET_ACCESS_KEY": "x"}.items():
        monkeypatch.setenv(k, v)
    with mock_aws():
        db = boto3.client("dynamodb")
        db.create_table(TableName="t", BillingMode="PAY_PER_REQUEST", KeySchema=[{"AttributeName": "id", "KeyType": "HASH"}],
                        AttributeDefinitions=[{"AttributeName": "id", "AttributeType": "S"}])
        spec = importlib.util.spec_from_file_location("feedback", FILE)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)

        def go(body, key=KEY, method="POST"):
            out = module.handler({"requestContext": {"http": {"method": method}}, "headers": {"x-tester-key": key},
                                  "body": body if isinstance(body, str) else json.dumps(body)}, None)
            return out["statusCode"], db.scan(TableName="t")["Items"]
        yield go


def test_saves_a_verdict_without_words(send):
    code, items = send({"verdict": "wrong", "source": "picture", "words": "private"})
    assert code == 201 and items[0]["verdict"]["S"] == "wrong" and "words" not in items[0]


def test_keeps_words_only_when_allowed(send):
    _, items = send({"verdict": "useful", "source": "text", "words": "A map", "may_keep_words": True})
    assert items[0]["words"]["S"] == "A map"


@pytest.mark.parametrize("body,key,method,code", [
    ({"verdict": "useful", "source": "text"}, "guess", "POST", 401),
    ({"verdict": "useful", "source": "text"}, KEY, "GET", 405),
    ({"verdict": "great", "source": "text"}, KEY, "POST", 400),
    ("[]", KEY, "POST", 400), ("nonsense", KEY, "POST", 400), ("x" * 3000, KEY, "POST", 413)])
def test_refuses_bad_requests(send, body, key, method, code):
    got, items = send(body, key, method)
    assert got == code and not items
