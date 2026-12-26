import {spawnSync} from 'node:child_process';
const where = process.env.REQUESTS_LOCAL
  ? ['--local', '--persist-to', process.env.REQUESTS_LOCAL]
  : ['--remote'];
const kv = (...a) => {
  const r = spawnSync(
    'npx',
    ['wrangler', 'kv', 'key', ...a, '--binding', 'REQUESTS', ...where],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        WRANGLER_HIDE_BANNER: 'true',
        WRANGLER_SEND_METRICS: 'false',
      },
      maxBuffer: 1e8,
    },
  );
  if (r.status !== 0) {
    console.error(r.stdout + r.stderr);
    process.exit(1);
  }
  return r.stdout;
};
export const names = () => JSON.parse(kv('list')).map((k) => k.name);
export const read = (k) => JSON.parse(kv('get', k, '--text'));
export const answer = (id, a) =>
  kv('put', `a:${id}`, JSON.stringify({...a, at: new Date().toISOString()}));
