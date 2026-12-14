/**
 * Scoped row mounted inside the `custom` preset: publish prompt.md as the
 * `preset_prompt` prompt variable.
 *
 * The official `@deepseek-ai/dsh-persona` row renders its `prefix` as a
 * template at prompt-render time. This row only supplies the variable value,
 * reading the file on each assembly so edits apply to the next request without
 * a restart or a preset reload.
 *
 * Deliberately registers no section and no suffix: section names/orders and
 * the persona suffix belong to the official persona row, so upstream prompt
 * changes cannot collide with a local duplicate.
 */
import { readFileSync } from 'node:fs'

/** Cordis plugin name shown in preset diagnostics. */
export const name = 'custom-preset-prompt'

/** The prompt registry must be ready before the variable is registered. */
export const inject = ['systemPrompt']

/** Variable name referenced by the persona row's `prefix`. */
const VARIABLE = 'preset_prompt'

/**
 * Read prompt.md once per prompt assembly.
 * @param path - absolute prompt file path.
 * @returns file text, or a visible placeholder when the file cannot be read.
 */
function readPrompt(path) {
  if (path === '') return '（预设提示词未配置：请在 dsh-custom-preset 的 promptFile 里填写 prompt.md 的路径。）'
  try {
    const text = readFileSync(path, 'utf8').trim()
    if (text.length > 0) return text
    return `（预设提示词为空：请在本预设的 ${path} 里写入提示词。）`
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return `（预设提示词读取失败：${path} — ${reason}）`
  }
}

/**
 * Register the prompt variable in the preset's scope.
 * @param ctx - preset-scoped Cordis context.
 * @param config - `{ promptFile }` row config.
 */
export function apply(ctx, config = {}) {
  const promptFile = typeof config.promptFile === 'string' ? config.promptFile.trim() : ''
  ctx.effect(
    () => ctx.systemPrompt.variable(VARIABLE, () => readPrompt(promptFile)),
    'custom-preset.prompt-variable()',
  )
}
