import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

const page = (name: string) => resolve(import.meta.dirname, 'src/renderer', name)

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    plugins: [react()],
    build: {
      rollupOptions: { input: { index: page('index.html'), render: page('render.html') } },
    },
  },
})
