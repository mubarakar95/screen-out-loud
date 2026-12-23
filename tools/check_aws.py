"""Creates the whole AWS setup on a local stand-in (moto), checks it, and removes it. No account and no cost.

What this can't show: that real AWS accepts it, that the spending alert works (moto has no support for it), or that the function runs there. The function itself is tested in tests/test_feedback.py.
"""
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

import boto3
from moto.server import ThreadedMotoServer

SRC = Path(__file__).parent.parent / "infra/aws"
server = ThreadedMotoServer(port=0, verbose=False)
server.start()
host, port = server.get_host_and_port()
url = f"http://127.0.0.1:{port}"
TIMEOUT = 75
names = ["dynamodb", "iam", "lambda", "logs", "sts"]
env = {**os.environ, "AWS_ACCESS_KEY_ID": "x", "AWS_SECRET_ACCESS_KEY": "x", "TF_VAR_tester_key": "only-for-the-local-stand-in", "TF_IN_AUTOMATION": "1"}


def tofu(*args):
    out = subprocess.run(["tofu", *args, "-no-color", "-input=false"], cwd=work, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=TIMEOUT)
    if out.returncode:
        print(out.stdout[-3500:])
        raise SystemExit(f"tofu {args[0]} failed")
    return out.stdout


with tempfile.TemporaryDirectory() as d:
    work = Path(d) / "aws"
    shutil.copytree(SRC, work, ignore=shutil.ignore_patterns(".terraform", "*.tfstate*"))
    (work / ".terraform").mkdir()
    (work / ".terraform/providers").symlink_to(SRC.resolve() / ".terraform/providers")
    (work / "local_override.tf").write_text(
        'provider "aws" {\n  skip_credentials_validation = true\n  skip_requesting_account_id = false\n  endpoints {\n'
        + "".join(f'    {n} = "{url}"\n' for n in names) + "  }\n}\n")
    print(tofu("apply", "-auto-approve").strip().splitlines()[-4:])
    aws = lambda n: boto3.client(n, region_name="me-central-1", endpoint_url=url, aws_access_key_id="x", aws_secret_access_key="x")
    fn = aws("lambda").get_function(FunctionName="screen-out-loud-feedback")["Configuration"]
    table = aws("dynamodb").describe_table(TableName="screen-out-loud-feedback")["Table"]["ProvisionedThroughput"]
    policy = aws("iam").get_role_policy(RoleName="screen-out-loud-feedback", PolicyName="save-feedback-and-write-logs")["PolicyDocument"]["Statement"]
    assert fn["Environment"]["Variables"]["TABLE"] == "screen-out-loud-feedback" and fn["MemorySize"] == 128
    assert table["ReadCapacityUnits"] == table["WriteCapacityUnits"] == 1
    assert policy[0]["Action"] == "dynamodb:PutItem" and "*" not in policy[0]["Resource"]
    again = tofu("plan")
    print("ok     created; the function may only add rows, and only to its own table")
    print("ok     a second run changes nothing" if "No changes" in again else "note   a second run would change: " + again[-600:])
    print(tofu("destroy", "-auto-approve").strip().splitlines()[-1])
    assert not aws("dynamodb").list_tables()["TableNames"]
server.stop()
