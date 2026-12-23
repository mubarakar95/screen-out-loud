# Screen Out Loud

**Says what's on a shared screen, for people who can't see it.**

When someone shares their screen in a meeting, a blind listener's screen reader gets a flat picture and nothing to read.
Screen Out Loud watches the shared screen, notices when something new appears, and says what it is.

[![Left: what Screen Out Loud said. Right: the slide it was describing, a map smeared into brown stripes.](docs/demo.png)](docs/demo.mp4)

[Watch the demo](docs/demo.mp4) (55 seconds, with sound). About six minutes into a real talk the speaker says "this happened, and it's a bit
confusing". The picture he means had already been described: *"A yellow background with three brown, horizontal, elongated shapes."*

## What it does

- **Notices real changes only.** It finds the speaker's camera tile by itself and ignores it.
- **Reads what was added**, not the whole slide again.
- **Describes pictures** with a small vision model on your own Mac.
- **Leaves out what the speaker already said** (recordings only for now, see Limits).
- **Admits doubt.** A tiny mark is located ("something small was marked in the bottom right"), not guessed at.
- **Reads everything on request**, through your own screen reader or the browser's voice.

## Try it

You need [uv](https://docs.astral.sh/uv/).

```bash
uv sync --extra mac                          # leave out "--extra mac" if you aren't on an Apple silicon Mac
SOL_PICTURES=mac uv run --extra mac uvicorn screenoutloud.app:app --port 8000
```

Open http://localhost:8000 and choose the window your meeting is in. The first start downloads the vision model (1.8 GB).
Without `SOL_PICTURES=mac` it reads text and tells you when there's a picture it can't describe.

A recording works too, and needs `ffmpeg`:

```bash
uv run --extra mac python -m screenoutloud.recording talk.mp4 --transcript talk.json --out report.json
```

## How well does it work?

Tested on **one** recorded talk of 17 minutes ([full report](docs/demo_report.json)), and tuned while looking at it.
So this shows that it works, not how often it's right on other talks.

| | |
|---|---|
| Screen changes reported after the first picture | 28, all real. I found none missed when checking frames 13 seconds apart |
| Picture descriptions, checked by eye | 12 of 13 fair, 1 misleading |
| Time to read text / describe a picture (M1, 8 GB) | about 0.5 s / 3 to 5 s |

The misleading one is at 10:31: it read one split shape as two shapes.

## Limits

- **No blind person has tested it yet.** That comes next, and it matters more than anything above.
- Live, it doesn't listen to the speaker yet, so it can repeat something they just said.
- The vision model is small. It gets shapes and layout, but can misread diagrams, so treat a description as a hint.
- English only. Pictures are described on Apple silicon Macs only.
- Share only what you're allowed to: other people in the meeting may expect that nothing is analysed.

## Privacy

Run on your own computer, nothing leaves it. Pictures are kept in memory while they're looked at, and never saved.
The Kubernetes setup blocks all outgoing traffic.

## Running it for more people

| | Checked how |
|---|---|
| `infra/k8s/app.yaml`: two copies, automatic scaling, no root, no way out to the internet | Run on k3s on a Mac with `tools/check_cluster.py`: reads a slide, survives a killed pod, updates without a failed request |
| `infra/aws/`: saves testers' feedback with Lambda and DynamoDB, sized for the always-free limits | Created and removed on a local stand-in with `tools/check_aws.py`. **Never deployed to real AWS** |

To run the Kubernetes check on a Mac (Colima is free, and needs about 7 GB of disk while it exists):

```bash
brew install colima docker kubernetes-cli
colima start --profile sol --cpu 2 --memory 2 --disk 12 --kubernetes
docker --context colima-sol build -t screen-out-loud:dev .
kubectl --context colima-sol apply -f infra/k8s/app.yaml
uv run python tools/check_cluster.py --context colima-sol
colima delete --profile sol --data            # gives the disk space back
```

For the AWS check: `brew install opentofu`, then `tofu -chdir=infra/aws init` and `uv run python tools/check_aws.py`.

## Credits

The code is [MIT](LICENSE).

The demo uses ["Falling off the edge of the world"](https://av.tib.eu/media/40826) by Craig de Stigter (doi:10.5446/40826),
[CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), shortened, with a voice added. Text reading: RapidOCR (Apache 2.0).
Pictures: Qwen3-VL-2B (Apache 2.0). Font: Figtree (SIL Open Font License, `assets/OFL.txt`).
