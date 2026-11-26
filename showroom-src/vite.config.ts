import { defineConfig } from 'vite'

export default defineConfig({
  base: '/showroom/jdv9382tdp/',
  server: { host: '127.0.0.1', port: 5181, strictPort: true },
  preview: { host: '127.0.0.1', port: 5181, strictPort: true },
  build: { outDir: '../showroom/jdv9382tdp', emptyOutDir: true },
})
