# Acasic

> Stop being the one who has to remember.

**English** | [日本語](README.ja.md)

![Three Acasic screens. Today's tasks and the people you are waiting for, fed by a waterfall. A river running through what comes after what. A pond for each person, with gates between them.](docs/images/around.en.png)

<sub>The real app with sample data. The interface is in Japanese.</sub>

Acasic is a one-person ledger that you and your AI assistant keep together. It holds your tasks and also what surrounds them: who you are waiting for, what comes after what, and what is not settled yet.

It is not for getting more done. It is for putting down what nags at you, so you can return to the one thing in front of you.

## What you keep in your head, and where it goes

| The voice in your head | In Acasic |
|---|---|
| Did they ever reply? | **待っていること** (Waiting) shows who, and for how many days |
| So what do I do next? | **今日やること** (Today) shows only what you can do now. Tasks blocked by an earlier one stay out |
| What was this for? | Once linked, **順番** (Order) traces today's task to where it leads |
| I think it was the 16th | It stays **a guess** until you answer yes |
| Did the AI change something? | Every change keeps who wrote it, when, and from what. Any change can be undone |

## Table of Contents

- [Promises](#promises)
- [Alongside other tools](#alongside-other-tools)
- [Limitations](#limitations)
- [Install](#install)
- [Usage](#usage)
- [MCP tools](#mcp-tools)
- [Security](#security)
- [Development](#development)
- [Maintainers](#maintainers)
- [Contributing](#contributing)
- [License](#license)

## Promises

You can only let go of something if you can check it later.

- **Events, not overwrites.** The ledger only grows. The current state is computed from the events, so any change can be undone.
- **Guesses stay guesses.** When the assistant is not sure, its entry waits under 確かめること (To check) until you answer yes or no.
- **Late news does not rewind.** State follows the time something happened, not the time it was entered. An old email added today cannot overrule yesterday's reply.
- **No blame.** There are no scores, streaks, or completion rates.
- **The ledger is yours.** It runs in your own Cloudflare account, and you can save all of it to a file at any time.
- **Works offline.** Changes made without a connection are kept on the device and sent later.

[docs/architecture.md](docs/architecture.md) explains how this works.

## Alongside other tools

You do not have to leave the tools you use. Keep meetings in your calendar and team work in your team's tool. Acasic is for what falls between them: the waiting, the order, the undecided, and the guesses that you carry yourself.

Acasic does not sync with other tools. Copying from mail or a calendar is the job of an assistant that can read them. You can also use Acasic by hand, without an assistant.

## Limitations

- Not a medical device. It does not diagnose, score, or alert anyone. It has not been tested with people who have ADHD or psychosis.
- Acasic sends no notifications. You see things when you open it.
- One ledger for one person. There are no accounts and no sharing.
- The interface and the tool replies are in Japanese only.
- Dates and times are always in Japan Standard Time.
- The server cannot check whether a source given by the assistant is true.
- Touch is tested in a phone-sized browser, not on real phones.

## Install

You need [Node.js](https://nodejs.org/) 22.19 or later and a [Cloudflare](https://www.cloudflare.com/) account. The free plan is enough to start.

```sh
git clone https://github.com/Fialuxe/3rdsecretary.git
cd 3rdsecretary
npm install
npm run setup
```

Setup has three steps:

1. It deploys Acasic to your own Cloudflare account.
2. It asks about importing from two older tools. Press Enter to skip.
3. It opens a page with a QR code for your phone and a link for your assistant.

Setup has been used on macOS only.

## Usage

Scan the QR code. The welcome screen asks for your name and your first task, then helps you connect your assistant. You can skip any step.

![Three welcome screens, one question each: your name, your first task, and connecting your assistant.](docs/images/welcome.png)

| Tab | What it shows |
|---|---|
| 今日 (Today) | Today's tasks, people you are waiting for, and open decisions, each fed by the same waterfall. Finish one and the water runs on |
| 川 (River) | Water falls from today and runs as far as things are done. Each closed gate is someone's turn; your answer opens yours. Double-tap the ground to dig a new task, or pull water out of a pool to make the next one |
| 予定 (Schedule) | One day, a week, a month, or everything up to the last deadline. The water has reached today |
| 人 (People) | A pond for each person. The water sits with whoever holds the task now, and flows on to the next person when it is done |

Settings also opens three other views: the project list, a map of everything, and the order of steps down to a goal.

**1つずつ見る** (One at a time) on the Today tab hides everything but one task. **調子のメモ** (Notes for low days), in Settings, keeps your own plan and phone numbers; the assistant's tools do not show it.

**＋ 追加** (Add) and **戻す** (Undo) are on every tab. Type one line, such as 「甲さんに図を送る 金曜まで」, and the due date and person are filled in. **設定** (Settings) has history, export, and your links.

## MCP tools

Give your assistant the link ending in `/m/…` as a remote MCP server (Streamable HTTP). No other key is needed.

| Tool | Purpose |
|---|---|
| `look` | Read the current state, one item's history, today, or the week |
| `add` | Add new tasks in one call. Only a title is needed; also splits an existing task |
| `change` | Add events with a source and a certainty: `said`, `record`, or `guess` |
| `undo` | Cancel the assistant's last change |
| `request` | Send a bug report or an idea to the maintainer |

If a reply is cut off, the assistant can send the same `change` again. It is recorded only once.

## Security

**Your link is the key.** There is no login. Anyone who has the link can read and change everything in your ledger, so treat it like a password. If it leaks, run `npm run setup` again: your data stays and every old link stops working.

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Development

```sh
npm test               # rules, MCP tools, import
npm run test:worker    # local Workers runtime with a real MCP client
npm run test:screen    # touch tests in a phone-sized browser (needs Playwright)
npm run lint
npm run typecheck
```

## Maintainers

[@Fialuxe](https://github.com/Fialuxe)

## Contributing

Bug reports and questions are welcome in [Issues](https://github.com/Fialuxe/3rdsecretary/issues). See [CONTRIBUTING.md](CONTRIBUTING.md) before you open a pull request.

## License

No license has been chosen yet.
