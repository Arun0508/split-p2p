import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

export default defineConfig({
  base: './',
  plugins: [react(), {
    name: 'offline-shell', apply: 'build',
    generateBundle(_, bundle) {
      const files = ['./','./index.html','./mark.svg','./icon-192.png','./icon-512.png','./manifest.webmanifest', ...Object.keys(bundle).filter(k => k.startsWith('assets/')).map(k => './'+k)]
      const template = readFileSync('sw.template.js','utf8')
      const revision = createHash('sha256').update(JSON.stringify(files)+template+readFileSync('index.html')).digest('hex').slice(0,16)
      this.emitFile({type:'asset',fileName:'sw.js',source:template.replace('SHELL_LIST',JSON.stringify(files)).replace('REVISION',revision)})
    }
  }],
  test: { include: ['src/**/*.test.ts'] }
})
