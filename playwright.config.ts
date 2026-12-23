import { defineConfig } from '@playwright/test'
// The app under test meets only through the local relay, never public ones.
const network={VITE_SIGNAL_URL:'ws://127.0.0.1:18787',VITE_NOSTR_RELAYS:'none',VITE_STUN_URLS:'none'}
const serve='--port 4321 --host 127.0.0.1 --strictPort'
export default defineConfig({
  testDir:'./e2e',timeout:90000,expect:{timeout:12000},workers:1,
  use:{baseURL:'http://127.0.0.1:4321',viewport:{width:390,height:844}},
  projects:[{name:'chromium',use:{browserName:'chromium'}},{name:'webkit',use:{browserName:'webkit'}}],
  webServer:[
    {command:process.env.TANDEM_E2E_SOURCE==='1'?`npx vite ${serve}`:`npx vite build --outDir dist-e2e --emptyOutDir && npx vite preview --outDir dist-e2e ${serve}`,
      url:'http://127.0.0.1:4321',env:network,timeout:180000},
    {command:'npm run signal',env:{PORT:'18787',HOST:'127.0.0.1'},port:18787}
  ]
})