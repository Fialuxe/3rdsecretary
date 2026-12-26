import eslintJs from '@eslint/js';
import jsdoc from 'eslint-plugin-jsdoc';
import globals from 'globals';

/** 短くても意味の決まっている名前。 */
const CLEAR_SHORT_NAMES = new Set(['id', 'x', 'y', 'z', 'to']);

/** 短い名前を使ってよい範囲の行数。Google JavaScript Style Guide 6.1 */
const MAX_SHORT_NAME_LINES = 10;

/** 10行を超えて使う変数に、2文字までの名前を付けさせない。 */
const descriptiveNames = {
  create(context) {
    const check = (scope) => {
      const {start, end} = scope.block.loc;
      const isLong = end.line - start.line + 1 > MAX_SHORT_NAME_LINES;
      for (const variable of isLong ? scope.variables : []) {
        const name = variable.name;
        const node = variable.identifiers[0];
        if (node && name.length <= 2 && !CLEAR_SHORT_NAMES.has(name)) {
          context.report({
            node,
            message: `「${name}」は短すぎる。10行を超えて使うなら、意味の分かる名前にする`,
          });
        }
      }
      scope.childScopes.forEach(check);
    };
    return {
      'Program:exit': () => check(context.sourceCode.scopeManager.globalScope),
    };
  },
};

export default [
  {ignores: ['worker/page.js', '.wrangler/']},
  eslintJs.configs.recommended,
  {
    languageOptions: {globals: {...globals.browser, ...globals.node}},
    plugins: {
      acasic: {rules: {'descriptive-names': descriptiveNames}},
      jsdoc,
    },
    rules: {
      'acasic/descriptive-names': 'error',
      curly: 'error',
      eqeqeq: ['error', 'always', {null: 'ignore'}],
      'jsdoc/check-param-names': ['error', {checkDestructured: false}],
      'jsdoc/require-jsdoc': ['error', {publicOnly: true}],
      'jsdoc/require-param': ['error', {checkDestructured: false}],
      'no-control-regex': 'off', // 制御文字を断るために使う
      'no-irregular-whitespace': ['error', {skipTemplates: true}],
      'no-var': 'error',
      'object-shorthand': 'error',
      'one-var': ['error', 'never'],
      'prefer-const': 'error',
    },
  },
];
