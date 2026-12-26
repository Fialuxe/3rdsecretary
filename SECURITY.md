# Security Policy

## Supported versions

Only the latest commit is supported.

## Reporting a vulnerability

Open an [issue](https://github.com/Fialuxe/3rdsecretary/issues) that says you found a security problem, **without the details**. The maintainer will arrange a private way to share them. Never include a link that contains a key.

脆弱性を見つけた時は、詳しい内容を書かずに Issue を開いてください。内容を渡す方法は、管理者から連絡します。

## What to know

- The link is the only key. Anyone who has it can read and change the whole ledger. This is by design for a one-person tool.
- The app link carries the key after `#`, which browsers do not send to the server. The app then removes it from the address bar and keeps it on the device.
- The assistant's link carries the key in its path (`/m/…`). Acasic's own log line masks it.
- Running `npm run setup` again replaces the key and disables every old link. The data stays.
- The server cannot tell you apart from an assistant that calls the app's API directly, because both use the same key.
