import path from 'node:path'

import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, import.meta.dirname, 'VITE_')
  return {
    define: {
      // The app uses the Composition API and imports I18nT where it renders translated markup.
      __VUE_I18N_LEGACY_API__: false,
      __VUE_I18N_FULL_INSTALL__: false,
      // Fold blank deployment IDs at build time so the optional video SDK drops out of the bundle.
      ...(command === 'build' && {
        'import.meta.env.VITE_TAVUS_DEPLOYMENT_ID': JSON.stringify(env.VITE_TAVUS_DEPLOYMENT_ID?.trim() ?? ''),
      }),
    },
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
