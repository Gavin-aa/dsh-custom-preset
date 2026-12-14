// Offline checks for the preset transform and the prompt variable.
// Self-contained: no DSH installation or app.asar extraction required.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildPlugins } from '../lib/index.js'
import { apply as applyPromptVariable } from '../lib/prompt-variable.js'

// Shape mirrors the relevant rows of a standard preset declaration, including
// the Loader's inert `!!js` representation.
const standardPlugins = [
  { id: 'persona', name: '@deepseek-ai/dsh-persona', config: { prefix: 'You are a coding agent powered by the {{model}} model.', suffix: 'Your working directory is {{cwd}}.' } },
  { id: 'tool-bash', name: '@deepseek-ai/dsh-tool-bash', disabled: { __jsExpr: "process.platform === 'win32'" } },
  { id: 'planning', name: 'cordis:group', group: true, config: [{ id: 'plan-mode', name: '@deepseek-ai/dsh-plan-mode' }] },
]
const original = JSON.stringify(standardPlugins)
const plugins = buildPlugins(standardPlugins, 'dsh-custom-preset/prompt-variable', 'C:/prompts/prompt.md')
const text = JSON.stringify(plugins)

const persona = plugins.find((row) => row.name === '@deepseek-ai/dsh-persona')
const promptRow = plugins.find((row) => row.id === 'custom-preset-prompt')

const checks = {
  'persona row exists': Boolean(persona),
  'persona prefix is the variable': persona?.config?.prefix === '{{preset_prompt}}',
  'persona suffix removed': persona !== undefined && !('suffix' in persona.config),
  'no cwd variable anywhere': !text.includes('{{cwd}}'),
  'prompt variable row appended': promptRow?.name === 'dsh-custom-preset/prompt-variable',
  'prompt file passed': promptRow?.config?.promptFile === 'C:/prompts/prompt.md',
  'source was not mutated': JSON.stringify(standardPlugins) === original,
  'row count grew by one': plugins.length === standardPlugins.length + 1,
  'group row preserved': plugins.some((row) => row.group === true && row.config?.[0]?.id === 'plan-mode'),
  'js expression preserved': plugins.some((row) => row.id === 'tool-bash' && row.disabled?.__jsExpr === "process.platform === 'win32'"),
}

// A preset without a persona row still gets one, at the front.
const inserted = buildPlugins([{ id: 'tool-x', name: '@deepseek-ai/dsh-tool-x' }], 'p', '/p.md')
checks['persona inserted when missing'] = inserted[0]?.name === '@deepseek-ai/dsh-persona'
checks['inserted persona uses variable'] = inserted[0]?.config?.prefix === '{{preset_prompt}}'

// Scoped prompt variable: fake ctx.effect + systemPrompt.variable.
const dir = mkdtempSync(join(tmpdir(), 'dsh-custom-preset-'))
const promptFile = join(dir, 'prompt.md')
writeFileSync(promptFile, '  custom persona text  \n')
let registered
const fakeCtx = {
  effect(callback) {
    return callback()
  },
  systemPrompt: {
    variable(name, provider) {
      registered = { name, provider }
      return () => {}
    },
  },
}
applyPromptVariable(fakeCtx, { promptFile })
checks['variable name is preset_prompt'] = registered?.name === 'preset_prompt'
checks['variable reads the file'] = registered?.provider() === 'custom persona text'

let failed = 0
for (const [label, ok] of Object.entries(checks)) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`)
  if (!ok) failed++
}
console.log(`\n${Object.keys(checks).length - failed}/${Object.keys(checks).length} passed`)
if (failed > 0) process.exitCode = 1
