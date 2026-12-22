import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

const page = (name: string) => resolve(import.meta.dirname, 'src/renderer', name)
const preload = (name: string) => resolve(import.meta.dirname, 'src/preload', name)

export default defineConfig({
  main: {},
  preload: {
    build: {
      rollupOptions: { input: { index: preload('index.ts'), render: preload('render.ts') } },
    },
  },
  renderer: {
    plugins: [react()],
    build: {
      rollupOptions: { input: { index: page('index.html'), render: page('render.html') } },
    },
  },
})
