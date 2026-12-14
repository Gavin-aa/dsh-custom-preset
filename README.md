# dsh-custom-preset

A profile bundle that keeps the `custom` agent preset derived from whatever
`standard` currently is, instead of storing a frozen copy of its plugin list.

## Why

An agent-preset declaration replaces the whole child-plugin list. Copying
`standard` into the profile therefore freezes every row at the copy date. When
a later DSH update removes a prompt variable or renames a plugin, the frozen
copy fails at session start — the failure surfaces long after the update and
looks unrelated to it.

## How it works

`lib/index.js` is a Host row. At startup it:

1. finds the live Loader declaration of `standard`
   (`name: '@deepseek-ai/dsh-agent-preset'`, `config.id: 'standard'`);
2. clones that `config.plugins`;
3. replaces the `@deepseek-ai/dsh-persona` row's `prefix` with
   `{{preset_prompt}}` and drops its local `suffix`;
4. appends `dsh-custom-preset/prompt-variable`, a preset-scoped row that
   registers the `preset_prompt` variable;
5. registers the resulting plugin list as the `custom` preset.

The preset-scoped row (`lib/prompt-variable.js`) reads `prompt.md` on every
prompt assembly, so edits apply to the next request without a restart. It
registers no section and no suffix: section names, orders, and the persona
suffix stay owned by the official persona row.

## Configuration

The row is declared in `cordis.patch.yml`:

| field | default | meaning |
|---|---|---|
| `presetId` | `custom` | ID the derived preset is registered under |
| `sourcePreset` | `standard` | Preset whose plugin list is copied |
| `promptFile` | — | Absolute path read by the prompt variable |
| `promptVariablePlugin` | `dsh-custom-preset/prompt-variable` | Row mounted inside the preset |
| `name` / `description` / `order` | — | Roster metadata for the derived preset |
| `statusFile` | next to `promptFile` | Where the result JSON is written |

## Diagnostics

`status.json` next to `prompt.md` records:

- `state: "ready"` — derived and mounted, no audit diagnostic;
- `state: "broken"` — mounted but a row failed the activation audit
  (`diagnostic` names it);
- `state: "error"` — source preset not found or registration threw (`error`).

`documentCheck.personaVariable` and `documentCheck.legacyCwdReference` are read
back from the registered declaration, so they describe the live preset rather
than the intended transform.

## Tests

```
node test/transform.test.mjs
```

Self-contained: no DSH install or `app.asar` extraction required.
