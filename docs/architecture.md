# Architecture

Acasic is one Cloudflare Worker with one SQLite-backed Durable Object. There is no framework and no build step beyond packing the files in `web/` into the Worker.

```mermaid
flowchart LR
  you[You: phone or computer] -->|/api| worker[Worker]
  assistant[AI assistant] -->|MCP at /m/key| worker
  worker --> ledger[(Ledger: Durable Object)]
  ledger --> events[events table]
  ledger --> layout[map positions table]
  worker -->|copy of requests| kv[(KV)]
```

## Events are the source of truth

Every change is an event that is added and never edited. `web/core.js` computes the current state from the events. The app and the server run the same file, so they always agree.

| Field | Meaning |
|---|---|
| `seq`, `batch` | Order of entry, and the change it belongs to |
| `happened`, `recorded` | When it happened, and when it was entered |
| `kind`, `item`, `data` | What happened, to which item, and the details |
| `by` | Who said it |
| `source` | Where it came from: `chat`, `mail`, `calendar`, `screen`, or `import` |
| `certainty` | `said`, `record`, or `guess` |

## Rules

- **The latest `happened` wins.** Order of entry only breaks ties. Future times are refused.
- **A guess does not change the state.** It waits for a yes or no.
- **Undo is an event too.** It cancels earlier events and deletes nothing.
- **Deleting is an event too.** A `drop` hides an item without counting it as done. What came before it is joined to what came after, and its contents move out unless you delete them as well. Cancelling the `drop` puts everything back.
- **One name per person.** A `person` event maps other spellings to the name you want to see, the way `me` does for you. Names are replaced when the ledger is read, so the recorded events, quotes, and notes keep their original wording.
- **Conflicts are refused, not merged.** The assistant sends the last `seq` it read. If you changed the same part of the same item since then, its whole change is refused with an explanation. Changes to different parts both go through.
- **Repeats are safe.** The same `batch` is recorded once.
- **Candidate dates are not deadlines.** Only deadlines and fixed dates affect the items that come before them.
- **A finished group is not closed for you.** When everything inside is done, Acasic asks.

## Low days

- **One at a time.** `ease` is an event only you can add. It changes what is shown, never what is stored. While it is on, `look` tells the assistant to mention one thing and leaves out old items and checks.
- **Personal notes.** The plan you write for bad days, and the optional daily mark, live in the `recall` table, not in the ledger. No MCP tool reads them. They are not secret from someone who holds the link. If two devices change the same record, the later edit wins, so unlike the ledger these can be overwritten.
- **Where it came from.** Each item says who wrote it and from what, using only the recorded event.

[04-perception.md](04-perception.md) (Japanese) gives the reasons and the evidence.

## Offline use

A service worker keeps a copy of the page files, so the app opens without a connection. It never stores `/api` replies or an address that contains a key.

The app draws from its local copy first, then asks the server only for newer events. Changes made offline stay in a queue on the device and are sent in order.

## Files

| Path | Role |
|---|---|
| `web/core.js` | Rules: events in, state out |
| `web/app.js`, `web/welcome.js` | Screens, and the first-run guide |
| `web/care.js` | Personal notes for low days |
| `web/people.js` | People as places: which person each task sits near, and which spellings are the same person |
| `web/overview.js` | The whole map: deadline ridges, next steps per project |
| `web/quick.js` | Reads a due date and a person from one typed line |
| `web/wire.js` | Pulling wires between card ports: connect, sprout, cut |
| `web/river.js` | Waterway: pools, channels and gates derived from the state |
| `web/water.js` | Waterway: water surface (WebGL), gates, names |
| `web/path.js` | Directed graph from now to the goal: model and layout |
| `web/remote.js`, `web/sw.js` | Sync, the offline queue, and opening offline |
| `worker/index.js` | Routes and storage |
| `worker/muse.js`, `worker/about.js` | The MCP tools, and what the assistant is told about them |
| `worker/request.js` | Requests from the assistant |
| `scripts/` | Setup, import, and release |

The code calls the assistant "Muse", the name of the first one that used it.
