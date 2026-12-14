import path from 'node:path'

import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, import.meta.dirname, 'VITE_')
  return {
    plugins: [vue({ template: { compilerOptions: { isCustomElement: (tag) => tag === 'tavus-embed' } } })],
    test: {
      environment: 'jsdom',
      include: ['src/**/*.test.ts'],
      setupFiles: './src/test/setup.ts',
      // Each test starts with cleared mock calls, restored vi.spyOn spies and unstubbed globals/envs.
      clearMocks: true,
      restoreMocks: true,
      unstubGlobals: true,
      unstubEnvs: true,
    },
    build: {
      // The prebuilt @tavus/embed SDK (~970 kB, one module that cannot be split) is loaded only when a live video
      // call starts. Every app chunk stays far below Vite's 500 kB default (the largest is under 150 kB).
      chunkSizeWarningLimit: 1000,
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, './src'),
      },
    },
    server: {
      port: 5174,
      strictPort: true,
      proxy: {
        '^/(?:api(?:/|$)|swagger-ui(?:/|\\.html$)|v3/api-docs(?:[/.]|$))': {
          // The end-to-end tests point the proxy at their own backend (playwright.config.ts).
          target: env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:8080',
          changeOrigin: true,
        },
      },
    },
  }
})
