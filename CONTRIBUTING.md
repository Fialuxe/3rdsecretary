# Contributing

Acasic is a personal tool, so its scope stays small. Issues and pull requests are welcome in English or Japanese（日本語でも書けます）.

## Before you start

- **Bugs:** open an issue with what you did, what happened, and what you expected.
- **Features:** open an issue first. Habit tracking, goal tracking, frequent notifications, and multi-user accounts are out of scope.
- **Never include personal data.** Use invented names and tasks in issues, tests, and screenshots. Never post a link that contains a key.

## Making a change

1. Write a test that fails without your change.
2. Make the change as small as you can.
3. Run everything:

   ```sh
   npm run format
   npm run lint
   npm run typecheck
   npm test
   npm run test:worker
   npm run test:screen
   ```

Screen changes must also meet [docs/acceptance.md](docs/acceptance.md) (Japanese).

## Code style

The code follows the [Google JavaScript Style Guide](https://google.github.io/styleguide/jsguide.html) and the [Google HTML/CSS Style Guide](https://google.github.io/styleguide/htmlcssguide.html). Prettier and ESLint check most of it.

- Names say what they mean. One- and two-letter names are only for scopes of ten lines or fewer.
- Every exported function has JSDoc with types. TypeScript checks those types everywhere except `web/app.js`. There are no `.ts` files and no build step.
- Comments are in Japanese and explain why, not what.
- Do not rename stored fields such as `kind`, `in`, and `by`. Existing ledgers depend on them.

## Releases

Only the maintainer deploys. `npm run ship` runs the checks, deploys, verifies the live site, and rolls back if it fails. Requests sent by the assistant follow [docs/03-requests.md](docs/03-requests.md) (Japanese).
