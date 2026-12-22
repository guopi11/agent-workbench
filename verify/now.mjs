import { writeFileSync } from 'node:fs'
writeFileSync(new URL('./now.txt', import.meta.url), new Date().toISOString())
