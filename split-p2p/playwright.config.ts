import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir:'./e2e',timeout:90000,expect:{timeout:12000},workers:1,
  use:{baseURL:'http://127.0.0.1:4321',viewport:{width:390,height:844}},
  projects:[{name:'chromium',use:{browserName:'chromium'}},{name:'webkit',use:{browserName:'webkit'}}],
  webServer:[
    {command:`npm run ${process.env.TANDEM_E2E_SOURCE==='1'?'dev':'preview'} -- --port 4321 --host 127.0.0.1 --strictPort`,url:'http://127.0.0.1:4321'},
    {command:'npm run signal',env:{PORT:'18787',HOST:'127.0.0.1'},port:18787}
  ]
})
