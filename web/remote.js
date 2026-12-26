/**
 * @fileoverview サーバーとのやりとり。
 * 鍵、手元の写し、まだ送れていない変更は、この端末だけに置く。
 */

/**
 * 端末に残したものを読む。
 * @param {string} k
 * @return {*}
 */
const readLocal = (k) => {
  try {
    return JSON.parse(localStorage.getItem(k));
  } catch {
    return null;
  }
};
/**
 * 端末に残す。入り切らなければ、次に全部読む。
 * @param {string} k
 * @param {*} v
 */
const writeLocal = (k, v) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* 入り切らなければ、次に全部読む */
  }
};
/**
 * サーバーとのやりとりを始める。つながらない間の変更は端末に置き、後で送る。
 * @param {{
 * got: function(!Array<*>, !Object<string, *>): void,
 * key: function(string): void,
 * state: function(string): void,
 * refused: function(string): void,
 * }} handlers 届いた時、鍵が要る時、つながり方が変わった時、断られた時に呼ぶ。
 */
export function connectServer({got, key: ask, state, refused}) {
  // リンクで開くと、鍵が # の後に付いてくる。サーバーには送られない。すぐ住所から消す
  const hash = /^#key=([\w-]{20,200})$/.exec(location.hash);
  if (hash) {
    writeLocal('key', hash[1]);
    history.replaceState(null, '', location.pathname);
  }
  let key = readLocal('key');
  let have = readLocal('have') ?? {events: [], pos: {}, seq: 0, moved: 0};
  const queue = readLocal('queue') ?? [];
  const moves = readLocal('moves') ?? {};
  let busy = false;
  let again = false;
  let halted = false;
  const call = async (path, body) => {
    const r = await fetch(`api${path}`, {
      method: body ? 'POST' : 'GET',
      cache: 'no-store',
      headers: {
        authorization: `Bearer ${key}`,
        ...(body ? {'content-type': 'application/json'} : {}),
      },
      body: body && JSON.stringify(body),
    });
    if (r.status === 401) {
      halted = true;
      ask(
        key ? 'このリンクはもう使えません。新しいリンクで開いてください。' : '',
      );
      throw new Error('key');
    }
    if (!r.ok) {
      throw Object.assign(new Error(`HTTP ${r.status}`), {
        status: r.status,
        message: (await r.json().catch(() => ({}))).message ?? '',
      });
    }
    return r.json();
  };
  /**
   * 画面に渡す。送っている間に手元で積んだ分は、届いた出来事の後ろに重ねる。
   */
  const tell = () =>
    got(
      [
        ...have.events,
        ...queue
          .flatMap((q) => q.events)
          .map((e, i) => ({...e, seq: have.seq + 1 + i})),
      ],
      Object.fromEntries(
        Object.entries({...have.pos, ...moves}).filter(([, p]) => p),
      ),
    );
  const store = () => {
    writeLocal('have', have);
    writeLocal('queue', queue);
    writeLocal('moves', moves);
  };
  /**
   * たまっている変更を送り、新しい出来事を受け取る。
   */
  async function sync() {
    if (busy) {
      again = true;
      return;
    }
    if (!key) {
      halted = true;
      return ask('');
    }
    if (halted) {
      return;
    }
    busy = true;
    again = false;
    let sentAny = false;
    try {
      while (queue.length) {
        const q = queue[0];
        const r = await call('/add', {
          batch: q.batch,
          ops: q.ops,
          happened: q.happened,
        }).catch((e) => {
          if (e.status >= 400 && e.status < 500 && e.status !== 429) {
            return {
              ok: false,
              message: e.message || '送れない変更がありました。',
            };
          }
          throw e;
        });
        sentAny = true;
        if (!r.ok) {
          queue.shift();
          store();
          tell();
          refused(r.message);
          continue;
        }
        const fresh = r.events.filter((e) => e.seq > have.seq);
        queue.shift();
        // 間にほかの出来事が無ければそのまま足す。あれば、下でまとめて読む
        if (fresh[0]?.seq === have.seq + 1) {
          have = {
            ...have,
            events: [...have.events, ...fresh],
            seq: fresh.at(-1).seq,
          };
        }
        store();
      }
      const sent = {...moves};
      if (Object.keys(sent).length) {
        await call('/layout', {items: sent});
        for (const [id, p] of Object.entries(sent)) {
          if (moves[id] === p) {
            delete moves[id];
          }
          if (p) {
            have.pos[id] = p;
          } else {
            delete have.pos[id];
          }
        }
        store();
      }
      const r = await call(`/state?after=${have.seq}&moved=${have.moved}`);
      const news = sentAny || r.reset || r.events.length || r.layout.length;
      if (r.reset) {
        have = {events: [], pos: {}, seq: 0, moved: 0};
      }
      for (const l of r.layout) {
        if (l.x === null) {
          delete have.pos[l.item];
        } else {
          have.pos[l.item] = {x: l.x, y: l.y};
        }
      }
      have = {
        ...have,
        events: [...have.events, ...r.events],
        seq: r.seq,
        moved: r.moved,
      };
      if (news) {
        store();
        tell();
      }
      state(queue.length ? '送っています' : '');
    } catch (e) {
      if (e.message !== 'key') {
        state(
          e.status === 429
            ? e.message
            : e.status
              ? `つながりません（${e.status}）`
              : queue.length
                ? `つながりません。${queue.length}件は、つながったら送ります`
                : 'つながりません。手元の写しです',
        );
      }
    }
    busy = false;
    if (again) {
      sync();
    }
  }
  setInterval(() => {
    if (!document.hidden) {
      sync();
    }
  }, 8000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      sync();
    }
  });
  addEventListener('online', sync);
  return {
    start() {
      if (have.events.length || queue.length) {
        tell();
      }
      sync();
    },
    use(t) {
      const k = /(?:^|#key=|\/m\/)([\w-]{20,200})\/?$/.exec(t)?.[1];
      if (!k) {
        return ask('リンクの形が違います。もう一度貼ってください。');
      }
      key = k;
      halted = false;
      writeLocal('key', k);
      sync();
    },
    add(q) {
      queue.push(q);
      store();
      sync();
    },
    place(id, p) {
      moves[id] = p;
      store();
      sync();
    },
    recall: (r) => call('/recall', r).catch(() => {}),
    recalls: () =>
      call('/recall').then(
        (r) => r.list,
        () => null,
      ),
    links: () => ({
      screen: `${location.origin}/#key=${key}`,
      muse: `${location.origin}/m/${key}`,
    }),
    waiting: () => queue.length,
    forget() {
      for (const k of ['key', 'have', 'queue', 'moves', 'shut']) {
        localStorage.removeItem(k);
      }
    },
  };
}
