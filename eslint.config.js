// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import jsxA11y from 'eslint-plugin-jsx-a11y-x';
import globals from 'globals';
import prettier from 'eslint-config-prettier';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', '**/coverage/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      // Logs must not carry personal data; use the Fastify logger (with redaction) instead.
      'no-console': ['error', { allow: ['warn', 'error'] }],
      eqeqeq: ['error', 'always'],
    },
  },
  {
    files: ['apps/api/**/*.ts', 'packages/shared/**/*.ts', '*.js', 'scripts/**/*.mjs', 'scripts/**/*.ts'],
    languageOptions: { globals: globals.node },
  },
  {
    // MySQL silently ignores inline column REFERENCES; 0001 is released and fixed by 0003.
    files: ['apps/api/src/db/migrations/**/*.ts'],
    ignores: ['apps/api/src/db/migrations/0001_foundation.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.property.name='references']",
          message: 'MySQL ignores inline REFERENCES. Use .addForeignKeyConstraint() on the table.',
        },
      ],
    },
  },
  {
    // CLIs talk to the operator on stdout.
    files: ['apps/api/src/cli/**/*.ts', 'scripts/**/*.mjs', 'scripts/**/*.ts'],
    rules: { 'no-console': 'off' },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    // Accessibility (roadmap H-5): static checks on every screen; keyboard and screen-reader users are first-class.
    ...jsxA11y.configs.recommended,
    files: ['apps/web/**/*.tsx'],
  },
  prettier,
);
