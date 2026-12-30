import { defineConfig } from 'eslint/config'
import js from '@eslint/js'
import prettier from 'eslint-config-prettier'
import vue from 'eslint-plugin-vue'
import tseslint from 'typescript-eslint'

export default defineConfig(
  {
    ignores: ['dist/**', 'test-results/**', 'coverage/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...vue.configs['flat/recommended'],
  {
    files: ['**/*.vue', '**/*.ts'],
    languageOptions: {
      parserOptions: {
        parser: tseslint.parser,
      },
    },
    rules: {
      // TypeScript and vue-tsc already report undefined names, so no-undef (and a globals list) is not needed.
      'no-undef': 'off',
      // The prop types say what may be undefined: a default stands only where a component needs one.
      'vue/require-default-prop': 'off',
      'no-promise-executor-return': 'error',
      'no-console': ['error', { allow: ['warn', 'error'] }],
      'vue/no-v-html': 'error',
    },
  },
  prettier,
)
