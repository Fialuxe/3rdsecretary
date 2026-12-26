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
- **Conflicts are refused, not merged.** The assistant sends the last `seq` it read. If you changed the same part of the same item since then, its whole change is refused with an explanation. Changes to different parts both go through.
- **Repeats are safe.** The same `batch` is recorded once.
- **Candidate dates are not deadlines.** Only deadlines and fixed dates affect the items that come before them.
- **A finished group is not closed for you.** When everything inside is done, Acasic asks.

## Offline use

The app draws from its local copy first, then asks the server only for newer events. Changes made offline stay in a queue on the device and are sent in order.

## Files

| Path | Role |
|---|---|
| `web/core.js` | Rules: events in, state out |
| `web/app.js`, `web/welcome.js` | Screens, and the first-run guide |
| `web/remote.js` | Sync and the offline queue |
| `worker/index.js` | Routes and storage |
| `worker/muse.js`, `worker/about.js` | The MCP tools, and what the assistant is told about them |
| `worker/request.js` | Requests from the assistant |
| `scripts/` | Setup, import, and release |

The code calls the assistant "Muse", the name of the first one that used it.
