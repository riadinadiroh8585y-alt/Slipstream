import tailwindcss from '@tailwindcss/vite'

// Slipstream: one Nuxt app. The browser app is a SPA (ssr: false); the API lives in server/api/v1
// as Nitro routes, and background jobs start from a Nitro plugin.
const WORKSPACE = ['@slipstream/core', '@slipstream/shared', '@slipstream/sim']

export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  telemetry: false,
  css: ['~/assets/css/main.css'],
  devServer: { host: '127.0.0.1', port: 5174 },
  app: {
    head: {
      htmlAttrs: { lang: 'en' },
      title: 'Slipstream: know your exit before you enter',
      bodyAttrs: { class: 'bg-page text-ink' },
      meta: [
        {
          name: 'description',
          content:
            'Slipstream simulates who sells before you in thin Solana pools, shows your realistic exit price and safe size, and places liquidity-aware stops. Powered by CoinGecko API.',
        },
        { name: 'color-scheme', content: 'dark' },
      ],
      link: [{ rel: 'icon', href: '/favicon.svg', type: 'image/svg+xml' }],
    },
  },
  vite: {
    plugins: [tailwindcss()],
    optimizeDeps: { exclude: WORKSPACE },
  },
  build: { transpile: WORKSPACE },
  nitro: {
    preset: 'node-server',
    // The workspace packages export raw TypeScript: bundle them instead of loading them from node_modules.
    externals: { inline: WORKSPACE },
    esbuild: { options: { target: 'es2022' } },
  },
  typescript: {
    tsConfig: { compilerOptions: { allowImportingTsExtensions: true, noUncheckedIndexedAccess: true } },
    nodeTsConfig: { compilerOptions: { allowImportingTsExtensions: true } },
    sharedTsConfig: { compilerOptions: { allowImportingTsExtensions: true } },
  },
})
