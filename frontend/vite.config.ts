import path from 'node:path'

import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

const localPort = 5175

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, import.meta.dirname, 'VITE_')
  return {
    plugins: [
      {
        name: 'omit-test-selectors',
        enforce: 'pre',
        apply: 'build',
        transform(code, id) {
          if (mode === 'e2e') return null
          if (id.endsWith('/useOverlayExit.ts')) return code.replace("'data-testid', ", '')
          if (id.endsWith('.vue') || id.endsWith('/xpLevel.ts')) {
            // Only the dedicated QA attributes and their constant view-model metadata.
            return code
              .replace(/\s+:?(?:data-testid|(?:row-)?test-id)="[^"]*"/g, '')
              .replace(/^\s*(?:readonly )?(?:rowTestId|testId)\??: string\s*$/gm, '')
              .replace(
                /\b(?:testId|(?:card|report|note|offer|show|error)TestId): (?:skip \? undefined : )?(?:'[^']*'|`[^`]*`|undefined),?/g,
                '',
              )
          }
          return null
        },
      },
      vue({ template: { compilerOptions: { isCustomElement: (tag) => tag === 'tavus-embed' } } }),
    ],
    test: {
      coverage: {
        provider: 'v8',
        reporter: ['text-summary', 'json-summary', 'lcov'],
        include: ['src/**/*.{vue,ts}'],
        exclude: ['src/test/**', 'src/**/*.test.ts', 'src/**/*.d.ts', 'src/types/**'],
      },
      environment: 'jsdom',
      include: ['src/**/*.test.ts', 'playwright.config.test.ts'],
      // Stylesheets are empty in tests, except for a test that reads them as text (classNames.test.ts).
      css: { include: /\.css\?raw$/ },
      setupFiles: ['./src/test/setup.ts'],
      // Each test starts with mocks as they were declared, restored vi.spyOn spies and unstubbed globals/envs.
      mockReset: true,
      restoreMocks: true,
      unstubGlobals: true,
      unstubEnvs: true,
      // A page journey takes about a second, but can pass the default 5 seconds while every core is busy.
      testTimeout: 15_000,
    },
    build: {
      target: 'esnext',
      // Cache startup dependencies separately and load shared controls together. Pages and the video SDK stay lazy.
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              { name: 'vendor', tags: ['$initial'], test: /node_modules/ },
              { name: 'app', tags: ['$initial'] },
              { name: 'ui', test: /[/\\]components[/\\]common[/\\]/, minShareCount: 2 },
            ],
          },
        },
      },
      // The prebuilt @tavus/embed SDK (1041 kB) ships as one module, loaded only when a live video call starts.
      chunkSizeWarningLimit: 1100,
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, './src'),
      },
    },
    preview: { port: localPort },
    server: {
      port: localPort,
      strictPort: true,
      proxy: {
        '^/api(?:/|$)': {
          target: env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:8081',
          changeOrigin: true,
        },
      },
    },
  }
})
