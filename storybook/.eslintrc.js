const path = require('path');

module.exports = {
  root: true,
  extends: [
    '../.eslintrc.js',
  ],
  env: {
    browser: true,
    es2021: true,
    node: true,
  },
  parserOptions: {
    project: path.resolve(__dirname, 'tsconfig.eslint.json'),
  },
  rules: {
    'import/no-extraneous-dependencies': 'off',
    'import/no-unresolved': ['error', {
      ignore: [
        '^virtual:paragon-token-manifest$',
        '^storybook/',
        '^~paragon-',
        '^@storybook/',
      ],
    }],
    'import/no-relative-packages': 'off',
    'import/extensions': 'off',
    'react/function-component-definition': 'off',
    'react/jsx-props-no-spreading': 'off',
    'react/require-default-props': 'off',
    'react/prop-types': 'off',
    'no-underscore-dangle': 'off',
  },
};
