import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // The app's own tests; server/, install/ and sandbox/ run theirs with node --test.
  test: { include: ['src/**/*.test.{js,jsx}'], environment: 'happy-dom', setupFiles: ['./src/test-setup.js'], globals: false },
})
