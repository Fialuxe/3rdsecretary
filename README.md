# Acasic

> A one-person to-do ledger that you and your AI assistant keep together.

**English** | [日本語](README.ja.md)

![A 30-second demo. The home screen lists today's tasks, people you are waiting for, and decisions. The assistant removes an item after a reply arrives, a guess is confirmed, and a task is added and then undone.](docs/images/demo.en.gif)

<sub>Recorded from the real app with sample data. The chat on the left is an illustration.</sub>

Open it and one screen answers three questions: what to do today, who you are waiting for, and what you need to decide. You edit it by touch. Your AI assistant edits the same ledger over [MCP](https://modelcontextprotocol.io/). Every change records who said it, when it happened, and where it came from.

The repository and the Worker are called `third-secretary`, the project's first name. Renaming them would break links that are already in use.

## Table of Contents

- [Security](#security)
- [Background](#background)
- [Install](#install)
- [Usage](#usage)
- [MCP tools](#mcp-tools)
- [Limitations](#limitations)
- [Development](#development)
- [Maintainers](#maintainers)
- [Contributing](#contributing)
- [License](#license)

## Security

**Your link is the key.** There is no login. Anyone who has the link can read and change everything in your ledger, so treat it like a password. If it leaks, run `npm run setup` again: your data stays and every old link stops working.

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Background

An assistant that rewrites your task list can quietly get it wrong. Acasic is built so that you can check it.

- **Events, not overwrites.** The ledger only grows. The current state is computed from the events, so any change can be undone.
- **Guesses stay guesses.** When the assistant is not sure, its entry waits under "To decide" until you answer yes or no.
- **Late news does not rewind.** State follows the time something happened, not the time it was entered. An old email added today cannot overrule yesterday's reply.
- **Works offline.** Changes made without a connection are kept on the device and sent later.

[docs/architecture.md](docs/architecture.md) explains how this works.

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
| 今日 (Today) | Today's tasks, people you are waiting for, and open decisions |
| プロジェクト (Projects) | The same three lists for each project, at any depth |
| 予定 (Schedule) | One day, a week, a month, or everything up to the last deadline |
| 地図 (Map) | Three views. People: tasks placed near the person they concern. Whole: deadlines, then next steps, then items as you zoom in; double-tap to add, drag to connect. Order: a directed graph from what you can do now down to the goal |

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

## Limitations

- Not a medical device. It does not diagnose, score, or alert anyone. It has not been tested with people who have ADHD or psychosis.
- One ledger for one person. There are no accounts and no sharing.
- The interface and the tool replies are in Japanese only.
- Dates and times are always in Japan Standard Time.
- The server cannot check whether a source given by the assistant is true.
- Touch is tested in a phone-sized browser, not on real phones.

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
