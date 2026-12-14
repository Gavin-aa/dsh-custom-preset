# dsh-custom-preset

**想要一个说你自己话的 agent，最省事的做法是复制一份「标准模式」再改提示词——然后 DSH 一升级，那份副本就崩了**，而且崩在会话启动那一刻，报错还看不出跟升级有关。

[English](README.en.md) · 中文

原因是预设声明的工作方式：一条 agent-preset 声明会**整体替换**子插件清单。你复制 `standard` 的那一刻，那份清单就冻结在复制日——里面每个插件名、每个提示词变量都是那天快照。之后上游删掉一个变量、把一个插件改名，冻结的副本照样去引用它，于是会话起不来，且失败点离原因很远。

这个插件换了个做法：**每次启动，现从活的 `standard` 抄一份**，只把人物设定那段换成你的 `prompt.md`。

## 它具体做了什么

插件本体是一个 Host 行。启动时它：

1. 找到 Loader 里活的 `standard` 声明（`name: '@deepseek-ai/dsh-agent-preset'`、`config.id: 'standard'`）；
2. 克隆它的 `config.plugins`；
3. 把里面 `@deepseek-ai/dsh-persona` 那行的 `prefix` 换成 `{{preset_prompt}}`，丢掉它本地的 `suffix`；
4. 追加一行 `dsh-custom-preset/prompt-variable`，这个预设作用域内的行负责把 `preset_prompt` 这个变量注册出来；
5. 把结果注册成 `custom` 预设。

所以「自定义模式」的插件清单**永远是当前的**：上游加工具、换插件名、删变量，你的副本跟着走，不需要你动手。你只负责写 `prompt.md`。

变量那行有个细节值得说：它在**每次组装提示词时**读一遍文件，所以改完 `prompt.md`，下一轮请求就生效，不用重启、不用重载预设。它也不注册 section、不注册 suffix——分节名、顺序、后缀都还是官方 persona 行的，上游改了也不会撞。

## 安装

```powershell
git clone https://github.com/Gavin-aa/dsh-custom-preset
```

DSH 里 **插件 → 添加插件** 选目录，或者：

```
plugin_manager  action=install_bundle  target=<克隆下来的目录>
plugin_manager  action=set_bundle      target=dsh-custom-preset  enabled=true
```

然后写你的提示词：

```
<dshHome>/.agent-presets/custom/prompt.md
```

Windows 上就是 `C:\Users\<你>\.dsh\.agent-presets\custom\prompt.md`（设了 `DSH_HOME` 就用它）。文件不在也照样能开会话——提示词里会顶上一句看得见的占位提示，而不是静默空白。

## 配置

行声明在 `cordis.patch.yml` 里：

| 字段 | 默认 | 含义 |
|---|---|---|
| `presetId` | `custom` | 派生出的预设 id |
| `sourcePreset` | `standard` | 抄哪一份预设 |
| `promptFile` | — | 提示词文件的绝对路径，用 `!!js` 按 `DSH_HOME` / `USERPROFILE` 推（默认值已经推好） |
| `promptVariablePlugin` | `dsh-custom-preset/prompt-variable` | 挂在预设内部提供变量那行 |
| `name` / `description` / `order` | — | 预设列表里显示的名字、说明、排序 |
| `statusFile` | 与 `promptFile` 同目录 | 派生结果写到哪 |

想换源、想在预设列表里换个名字和排序，改这张表就够了，不用碰代码。

## 出问题看哪里

`status.json` 就写在 `prompt.md` 旁边，三种状态：

- `ready`——派生成功、挂载完成，没有审计诊断；
- `broken`——挂上了，但某一行没通过激活审计（`diagnostic` 里写着是哪一行）；
- `error`——找不到源预设，或注册时抛错（`error` 里是原因）。

`documentCheck` 里的 `personaVariable` 和 `legacyCwdReference` 是从**注册完成的声明**回读的，不是从「打算怎么改」推的，所以它描述的是活着的那份预设。

## 测试

```powershell
node test/transform.test.mjs   # 14 项，自带 fixture，不需要装 DSH
```

## 边界

- 只换人物设定那一段。工具集、子代理路由、压缩设置全部继承 `sourcePreset`——这对多数人是想要的，但如果你想砍工具，这个插件不管。
- 源预设必须真的存在。`sourcePreset: standard` 而那一行被别的插件关掉了，就只能是 `error`。
- 一个 profile 里挂一份就好。两份改同一个 `presetId`，后注册的会被注册表拒。
- 改 `cordis.patch.yml` 属于插件配置变更，插件管理器会提示 `restart-required`；改 `prompt.md` 不用重启。

## 许可

MIT
