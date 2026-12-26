/**
 * @fileoverview はじめの案内。リンクを貼る画面と、最初の3つ（名前、最初の1つ、Muse）。
 * どれもとばせる。途中で閉じても、続きから出る。
 */

const INSTALL_URL = 'https://github.com/Fialuxe/3rdsecretary#install';
const STEP_COUNT = 3;

/**
 * 入力とボタンが1つずつの欄を作る。
 * @param {string} label
 * @param {string} attributes
 * @param {string} button
 * @return {string}
 */
const renderQuestion = (label, attributes, button) =>
  `<label>${label}<input autocomplete="off" ${attributes}></label><button class="primary">${button}</button>`;

/**
 * はじめの案内を用意する。
 * @param {{
 * localStore: {get: function(string): *, set: function(string, *): void},
 * escapeHtml: function(*): string,
 * openLink: function(string): void,
 * setName: function(string): boolean,
 * addItem: function(string): boolean,
 * copyMuseLink: function(): void,
 * }} actions 案内の中で押した時の動き。
 * @return {{askLink: function(boolean): void, start: function(): void, resume: function(boolean): void}}
 */
export function createWelcome({
  localStore,
  escapeHtml,
  openLink,
  setName,
  addItem,
  copyMuseLink,
}) {
  const root = document.getElementById('welcome');
  let step = null;

  const show = (html) => {
    root.innerHTML = `<form>${html}</form>`;
    document.body.toggleAttribute('data-welcome', true);
    root.querySelector('input')?.focus();
  };
  const hide = () => {
    step = null;
    root.innerHTML = '';
    document.body.toggleAttribute('data-welcome', false);
  };
  const save = (draft = '') => localStore.set('welcome', {step, draft});

  /**
   * 今の段を描く。
   * @param {string=} draft 書きかけの文字。
   */
  const render = (draft = '') => {
    const value = `value="${escapeHtml(draft)}"`;
    const skip = '<button type="button" data-action="skip">とばす</button>';
    const count = `<p class="muted">${step} / ${STEP_COUNT}</p>`;
    show(
      {
        1: `${count}<h2>Welcome!</h2><p>ようこそ、Acasicへ。はじめに3つだけ聞きます。あとから「設定」で変えられます。</p>${renderQuestion('なんと呼びますか', `${value} maxlength="20" placeholder="例: 甲野" enterkeyhint="next"`, '次へ')}${skip}`,
        2: `${count}<h2>最初の1つ</h2><p>いま気になっていることを、1つだけ書きます。日付やまとまりは、あとで足せます。</p>${renderQuestion('何をする？', `${value} maxlength="80" placeholder="例: 申請書を送る" enterkeyhint="next"`, '追加して次へ')}${skip}`,
        3: `${count}<h2>Museとつなぐ</h2><p>話したことを、Museがここに書き込めるようになります。使わないなら、そのまま始められます。</p><ol><li>下のボタンでリンクを写す</li><li>MuseのMCPの追加に貼る。鍵の欄は空のまま</li></ol><p class="muted">リンクを知っている人は、中身を読んで変えられます。</p><button type="button" data-action="copy-muse-link">Museに渡すリンクを写す</button><button class="primary">はじめる</button>`,
      }[step],
    );
  };
  const goTo = (next) => {
    step = next;
    if (step > STEP_COUNT) {
      hide();
      localStore.set('welcome', {step: 'done'});
    } else {
      save();
      render();
    }
  };

  root.addEventListener('submit', (event) => {
    event.preventDefault();
    const text = root.querySelector('input')?.value.replace(/\s+/g, ' ').trim();
    if (step === null) {
      if (text) {
        openLink(text);
      }
    } else if (
      step === 3 ||
      !text ||
      (step === 1 ? setName(text) : addItem(text))
    ) {
      goTo(step + 1);
    }
  });
  root.addEventListener('input', () => {
    if (step !== null) {
      save(root.querySelector('input').value);
    }
  });
  root.addEventListener('click', (event) => {
    const target = /** @type {!Element} */ (event.target);
    const action = target.closest('[data-action]')?.getAttribute('data-action');
    if (action === 'skip') {
      goTo(step + 1);
    } else if (action === 'copy-muse-link') {
      copyMuseLink();
    }
  });

  return {
    /**
     * リンクを貼る画面を出す。書いている途中なら、描き直さない。
     * @param {boolean} isReturning この端末に、前の写しがあるかどうか。
     */
    askLink(isReturning) {
      if (root.querySelector('#key-input')) {
        return;
      }
      step = null;
      show(
        `<h2>${isReturning ? 'リンクで開く' : 'Welcome!'}</h2><p>${isReturning ? '新しいリンクを貼ると、続きから使えます。' : 'ようこそ、Acasicへ。やること、待っていること、決めることを、1か所で見られます。'}</p>${renderQuestion('あなたのリンク', 'id="key-input" autocapitalize="off" spellcheck="false" required', '開く')}<details><summary>リンクはどこ？</summary><p>ほかの端末で使っているなら、その端末の「設定」の「ほかの端末とMuse」で写せます。</p><p>はじめてなら、<a href="${INSTALL_URL}">作り方</a>を見て、自分用のものを用意します。</p></details>`,
      );
    },
    /** 最初の段から始める。 */
    start: () => goTo(1),
    /**
     * つながった時に呼ぶ。空なら案内を始め、途中なら続きを出し、ほかは閉じる。
     * @param {boolean} isEmpty 記録が空かどうか。
     */
    resume(isEmpty) {
      if (step !== null) {
        return;
      }
      const saved = localStore.get('welcome');
      if (saved?.step >= 1) {
        step = saved.step;
        render(saved.draft);
      } else if (isEmpty && !saved) {
        goTo(1);
      } else {
        hide();
      }
    },
  };
}
