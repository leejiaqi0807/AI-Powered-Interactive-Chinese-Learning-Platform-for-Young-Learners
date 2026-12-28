import path from 'node:path'

import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import { controlAudit } from './e2e/controlAudit.ts'

const localPort = 5175

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, import.meta.dirname, 'VITE_')
  return {
    plugins: [
      process.env.E2E_CONTROL_AUDIT === '1' && controlAudit(),
      vue({ template: { compilerOptions: { isCustomElement: (tag) => tag === 'tavus-embed' } } }),
    ],
    test: {
      environment: 'jsdom',
      include: ['src/**/*.test.ts'],
      // Stylesheets are empty in tests, except for a test that reads them as text (classNames.test.ts).
      css: { include: /\.css\?raw$/ },
      setupFiles: [
        './src/test/setup.ts',
        ...(process.env.E2E_CONTROL_AUDIT === '1' ? ['./src/test/controlAudit.ts'] : []),
      ],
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
      // The prebuilt @tavus/embed SDK ships as one module, loaded only when a live video call starts.
      chunkSizeWarningLimit: 1000,
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, './src'),
      },
    },
    preview: { port: localPort, strictPort: true },
    server: {
      port: localPort,
      strictPort: true,
      proxy: {
        '^/(?:api(?:/|$)|swagger-ui(?:/|\\.html$)|v3/api-docs(?:[/.]|$))': {
          // The end-to-end tests point the proxy at their own backend (playwright.config.ts).
          target: env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:8081',
          changeOrigin: true,
        },
      },
    },
  }
})
