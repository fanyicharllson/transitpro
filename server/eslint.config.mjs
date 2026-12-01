import js from '@eslint/js';
import tseslint from 'typescript-eslint';

// Static analysis of the server (npm run lint). The pipeline refuses any error or warning.
export default tseslint.config(
  { ignores: ['dist', 'coverage', 'uploads'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-eval': 'error',
      'prefer-const': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', destructuredArrayIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-namespace': 'off', // Express.Request is extended with a namespace
    },
  },
);
