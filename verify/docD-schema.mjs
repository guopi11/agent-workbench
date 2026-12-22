import { readFileSync, writeFileSync } from 'node:fs'
const s = readFileSync('c:/project2/agent/web/prisma/schema.prisma', 'utf8')
const want = ['RecreateProject', 'CanvasChange', 'GenerateModel', 'GenerateResult', 'GenerateTask', 'HighlightPoint', 'PointsLedger', 'PersonAsset', 'PersonalAsset', 'AssistantInteraction', 'AssistantMessage', 'AssistantRun', 'AssistantSkill', 'AssistantThread', 'User', 'Drama']
let out = ''
for (const m of want) {
  const i = s.indexOf(`model ${m} {`)
  if (i < 0) { out += `MISSING ${m}\n\n`; continue }
  const j = s.indexOf('\n}', i)
  out += s.slice(i, j + 2) + '\n\n'
}
writeFileSync('c:/project2/agent/verify/docD-schema.txt', out)
