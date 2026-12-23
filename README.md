# Screen Out Loud

**Says what's on a shared screen, for people who can't see it.**

When someone shares their screen in a meeting, a blind listener's screen reader gets a flat picture and nothing to read.
Screen Out Loud watches the shared screen, notices when something new appears, and says what it is.

[![Left: what Screen Out Loud said. Right: the slide it was describing, a map smeared into brown stripes.](docs/demo.png)](docs/demo.mp4)

[Watch the demo](docs/demo.mp4) (55 seconds, with sound). About six minutes into a real talk the speaker says "this happened, and it's a bit
confusing". The picture he means had already been described: *"A yellow background with three brown, horizontal, elongated shapes."*

**[Open the app](https://screen-out-loud.mubarakar95.workers.dev)** in Chrome or Edge on a computer, and choose "Try it with a sample talk". Nothing to sign up for, and nothing from your meeting leaves your computer.

## What it does

- **Notices real changes only.** It finds the speaker's camera tile by itself and ignores it.
- **Reads what was added**, not the whole slide again.
- **Describes pictures** with a small vision model on your own computer. These always start with "Picture".
- **Listens to the speaker**, so it can wait for a pause and leave out what they already said.
- **Keeps a list of every slide** with its words, which you can save as a text file.
- **Works while you're in the meeting window**, and without internet once it's set up.
- **Admits doubt.** A tiny mark is located ("something small was marked in the bottom right"), not guessed at.
- **Reads everything on request**, through your own screen reader or the browser's voice.

## Try it

Open **https://screen-out-loud.mubarakar95.workers.dev** in Chrome or Edge and choose **Try it with a sample talk**, or the window your meeting is in.
Reading text works straight away. Two optional downloads add the rest: picture descriptions (670 MB) and listening (65 MB).
To share sound from a meeting, pick its browser tab. Whether a desktop app's window can share sound depends on your computer.

To run it from the code, you need [Node.js](https://nodejs.org) 22 or newer:

```bash
cd app
npm ci
npm run dev -- --hosted                      # then open http://localhost:8092
```

The first version, in Python, is still here in `screenoutloud/`. It has a bigger picture model for Apple silicon Macs, and can work through a recording:

```bash
uv run --extra mac python -m screenoutloud.recording talk.mp4 --transcript talk.json --out report.json
```

## How well does it work?

Tested on **one** recorded talk of 17 minutes, and tuned while looking at it.
So this shows that it works, not how often it's right on other talks. Measured on a MacBook with an M1 chip and 8 GB of memory.

| | The app (in Chrome) | Python version (Mac) |
|---|---|---|
| Screen changes reported after the first picture | 28 | the same 28, all real. I found none missed when checking frames 13 seconds apart |
| Lines of text read the same by both | 195 of 211 | |
| Picture descriptions, checked by eye | 9 of 13 fair, 4 with a wrong detail | 12 of 13 fair, 1 misleading ([report](docs/demo_report.json)) |
| Time to describe a picture | 2 to 3 s, but 4 to 10 s when the computer was short of memory | 3 to 5 s |

The app was also tested by sharing a real browser tab while the app's own tab was hidden, offline, and with an automatic
accessibility check (axe, no problems found). `node app/tools/check.mjs ADDRESS` checks a first visit, a second visit, installing and offline use. An automatic check finds only some problems, so it doesn't replace blind testers.

## Limits

- **No blind person has tested it yet.** That comes next, and it matters more than anything above.
- The vision model is small. It gets shapes and layout, but can misread diagrams, so treat a description as a hint.
  Small windows make it worse: a map smeared into brown stripes became "a horizontal metallic tube" when shared at 800 by 410 pixels.
- English only. Chrome or Edge on a computer only: phones, Safari and Firefox can't share a window with a page this way yet.
- Tested on one Mac. Windows is where most screen reader users are, and it hasn't been tried there.
- With 8 GB of memory, describing pictures can slow down other programs.
- Share only what you're allowed to: other people in the meeting may expect that nothing is analysed.

## Privacy

Run on your own computer, nothing leaves it. Pictures are kept in memory while they're looked at, and never saved.
The app fetches its models from Hugging Face the first time, which sees an ordinary download and none of your meeting.

## The server version

The Python version can also run as a server. The app doesn't need this.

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
Pictures: Qwen3.5-0.8B in the app, Qwen3-VL-2B in Python (both Apache 2.0). Listening: Moonshine Base (MIT). In the browser: ONNX Runtime Web (MIT) and Transformers.js (Apache 2.0). Font: Figtree (SIL Open Font License, `assets/OFL.txt`).
