/**
 * Build the `custom` agent preset from the *live* `standard` preset.
 *
 * Why this exists: a preset declaration replaces the whole child-plugin list,
 * so copying `standard` into the profile freezes every row (tools, groups,
 * configs) at the copy date. The shipped preset keeps moving — rows are added,
 * removed, renamed, and prompt internals change — and a frozen copy then fails
 * at session start long after the update that caused it.
 *
 * Instead, this Host row reads the standard preset's current declaration from
 * the Loader, clones its plugin list, and changes exactly one thing: the
 * persona row's prefix becomes the `{{preset_prompt}}` variable. A scoped
 * companion row (`./prompt-variable`) reads prompt.md on every prompt
 * assembly, so editing the file still applies without a restart.
 *
 * Nothing here may throw during activation: a broken Host row would take the
 * whole profile down. Failures are written to `status.json` next to prompt.md
 * and logged, and the custom preset is simply absent until the next start.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** Cordis plugin name shown in Loader diagnostics. */
export const name = 'custom-preset-from-standard'

/** The Loader entry tree and the preset registry must both exist. */
export const inject = ['loader', 'agentPresets']

/** Package that declares agent presets; one row per preset. */
const PRESET_DECLARATION = '@deepseek-ai/dsh-agent-preset'

/** The row whose `prefix` carries the preset persona. */
const PERSONA_ROW = '@deepseek-ai/dsh-persona'

/** Shipped compaction backend row replaced by the better-dsh-compact backend. */
const COMPACTION_BACKEND_ROW = '@deepseek-ai/dsh-compaction-basic'

/** Row id given to the replacement backend. */
const COMPACTION_ROW_ID = 'compaction-segmented'

/** Module name of the replacement backend. */
const COMPACTION_REPLACEMENT = 'better-dsh-compact'

/** Pruner row dropped alongside the swap: it damages the summarizer's input. */
const COMPACTION_PRUNER_ROW = '@deepseek-ai/dsh-compaction-tool-result-pruner'

/**
 * Swap the shipped compaction backend for better-dsh-compact inside a cloned
 * plugin list.
 *
 * `standard` may already have been swapped by the `better-dsh-compact/presets`
 * Host row, which mutates the live declaration before this preset is derived;
 * the transform is therefore idempotent and simply finds nothing to do then.
 *
 * @param rows - child rows of one preset, mutated in place.
 * @param backendConfig - configuration handed to the replacement row.
 * @returns the same array, for chaining.
 */
export function swapCompactionBackend(rows, backendConfig) {
  const walk = (list) => {
    for (let index = list.length - 1; index >= 0; index -= 1) {
      const row = list[index]
      if (row === null || typeof row !== 'object') continue
      if (row.name === COMPACTION_PRUNER_ROW) {
        list.splice(index, 1)
        continue
      }
      if (row.name === COMPACTION_BACKEND_ROW) {
        list[index] = {
          id: COMPACTION_ROW_ID,
          name: COMPACTION_REPLACEMENT,
          ...backendConfig === undefined ? {} : { config: { ...backendConfig } },
        }
        continue
      }
      if (Array.isArray(row.config)) walk(row.config)
    }
  }
  walk(rows)
  return rows
}

/** Prompt variable registered by `./prompt-variable.js`. */
const PROMPT_VARIABLE = 'preset_prompt'

/** Literal section prefix: interpolation happens at prompt-render time. */
const PROMPT_REFERENCE = '{{' + PROMPT_VARIABLE + '}}'

/** Retry cadence while the source declaration is still being created. */
const RETRY_MS = 100

/** Give up after roughly one minute of waiting for the source preset. */
const MAX_ATTEMPTS = 600

/**
 * Deep-clone plain YAML data. The Loader represents `!!js` scalars as plain
 * `{ __jsExpr }` objects, so a JSON round-trip preserves them exactly.
 * @param value - parsed preset data.
 * @returns a detached copy safe to mutate.
 */
function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

/**
 * Replace the persona prompt in a copy of the source plugin list.
 * @param sourcePlugins - the live standard preset's child rows.
 * @param promptPlugin - module name of the scoped prompt-variable row.
 * @param promptFile - absolute prompt.md path handed to that row.
 * @returns a new plugin list for the custom preset.
 */
export function buildPlugins(sourcePlugins, promptPlugin, promptFile, compactionBackend) {
  const plugins = clone(sourcePlugins)
  swapCompactionBackend(plugins, compactionBackend)
  const persona = plugins.find((row) => row !== null && typeof row === 'object' && row.name === PERSONA_ROW)
  const personaRow = persona ?? { id: 'persona', name: PERSONA_ROW, config: {} }
  if (persona === undefined) plugins.unshift(personaRow)
  personaRow.config = { ...(personaRow.config ?? {}), prefix: PROMPT_REFERENCE }
  // The official persona row shadows the deployment suffix with an empty
  // section by design. Dropping `suffix` keeps that behaviour without
  // hardcoding today's suffix text (the `{{cwd}}` breakage).
  delete personaRow.config.suffix

  const promptRowIndex = plugins.findIndex((row) => row !== null && typeof row === 'object' && row.id === 'custom-preset-prompt')
  if (promptRowIndex >= 0) plugins.splice(promptRowIndex, 1)
  plugins.push({
    id: 'custom-preset-prompt',
    name: promptPlugin,
    config: { promptFile },
  })
  return plugins
}

/**
 * Mount the profile row.
 * @param ctx - Host Cordis context.
 * @param config - row config from cordis.patch.yml.
 */
export function apply(ctx, config = {}) {
  const presetId = typeof config.presetId === 'string' && config.presetId.trim() ? config.presetId.trim() : 'custom'
  const sourcePreset = typeof config.sourcePreset === 'string' && config.sourcePreset.trim() ? config.sourcePreset.trim() : 'standard'
  const promptFile = typeof config.promptFile === 'string' ? config.promptFile.trim() : ''
  const promptPlugin = typeof config.promptVariablePlugin === 'string' && config.promptVariablePlugin.trim()
    ? config.promptVariablePlugin.trim()
    : 'dsh-custom-preset/prompt-variable'
  const statusFile = typeof config.statusFile === 'string' && config.statusFile.trim()
    ? config.statusFile.trim()
    : join(dirname(promptFile || 'prompt.md'), 'status.json')
  // Passed through to the replacement compaction row; `undefined` keeps that
  // row on its own defaults.
  const compactionBackend = config.compactionBackend !== null && typeof config.compactionBackend === 'object'
    ? config.compactionBackend
    : undefined

  let stopped = false
  let timer
  let attempts = 0
  let unregister

  const writeStatus = (state, detail = {}) => {
    try {
      mkdirSync(dirname(statusFile), { recursive: true })
      writeFileSync(statusFile, `${JSON.stringify({
        state,
        presetId,
        sourcePreset,
        promptFile,
        at: new Date().toISOString(),
        ...detail,
      }, null, 2)}\n`)
    } catch (error) {
      try { ctx.logger?.warn?.(`custom preset status write failed: ${String(error)}`) } catch {}
    }
  }

  const log = (message) => {
    try { ctx.logger?.info?.(`custom preset: ${message}`) } catch {}
  }

  /** Find the live declaration of the source preset in the Loader tree. */
  const findSource = () => {
    try {
      for (const entry of ctx.loader.entries()) {
        const options = entry.options
        if (options?.name !== PRESET_DECLARATION) continue
        if (options.config?.id !== sourcePreset) continue
        return options.config
      }
    } catch (error) {
      log(`loader scan failed: ${String(error)}`)
    }
    return undefined
  }

  const register = async () => {
    const source = findSource()
    if (source === undefined) return false
    const sourcePlugins = source.plugins
    if (!Array.isArray(sourcePlugins) || sourcePlugins.length === 0) return false

    const plugins = buildPlugins(sourcePlugins, promptPlugin, promptFile, compactionBackend)
    let dispose
    try {
      dispose = await ctx.agentPresets.register({
        id: presetId,
        name: config.name,
        description: config.description,
        order: config.order,
        plugins,
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      // A previous revision (typically the static preset this bundle replaces,
      // or an HMR reload's old instance) may still be registered. Wait for its
      // disposer instead of failing the whole transition.
      if (message.includes(`Duplicate agent preset: ${presetId}`)) return false
      writeStatus('error', { error: message })
      log(`registration failed: ${message}`)
      return true
    }

    if (stopped) {
      await dispose()
      return true
    }
    unregister = dispose

    const roster = await Promise.race([
      ctx.agentPresets.list(),
      new Promise((resolve) => setTimeout(() => resolve(undefined), 10_000)),
    ]).catch(() => undefined)
    const row = roster?.find((item) => item.id === presetId)
    const diagnostic = row?.broken
    // Read the registered declaration back: this is the same document the Web
    // UI shows, so it proves the live definition (not just our input) carries
    // the variable and no longer references the removed `cwd` variable.
    let documentCheck
    try {
      const document = await ctx.agentPresets.readDocument(presetId)
      documentCheck = {
        personaVariable: document.content.includes('{{' + PROMPT_VARIABLE + '}}'),
        legacyCwdReference: document.content.includes('{{cwd}}'),
      }
    } catch {
      documentCheck = undefined
    }
    writeStatus(diagnostic === undefined ? 'ready' : 'broken', {
      pluginCount: plugins.length,
      sourcePluginCount: sourcePlugins.length,
      ...(documentCheck === undefined ? {} : { documentCheck }),
      ...(diagnostic === undefined ? {} : { diagnostic }),
    })
    log(diagnostic === undefined ? `registered "${presetId}" from "${sourcePreset}"` : `registered "${presetId}" but it is unusable: ${diagnostic}`)
    return true
  }

  const schedule = () => {
    if (stopped) return
    attempts += 1
    if (attempts > MAX_ATTEMPTS) {
      writeStatus('error', { error: `source preset "${sourcePreset}" was not found within ${Math.round((MAX_ATTEMPTS * RETRY_MS) / 1000)}s` })
      return
    }
    timer = setTimeout(() => {
      timer = undefined
      void register().then((done) => {
        if (!done) schedule()
      }).catch((error) => {
        writeStatus('error', { error: error instanceof Error ? error.message : String(error) })
      })
    }, RETRY_MS)
    // Do not keep the process alive just to wait for a preset declaration.
    timer.unref?.()
  }

  ctx.effect(() => {
    schedule()
    return async () => {
      stopped = true
      if (timer !== undefined) clearTimeout(timer)
      if (unregister !== undefined) await unregister()
    }
  }, 'custom-preset.register')
}
