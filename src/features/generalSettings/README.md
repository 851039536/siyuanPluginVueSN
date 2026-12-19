# 通用设置

提供综合性配置管理，是插件的核心设置中心。包含文档计数管理、高亮管理、书签标记、技能库查看、字体设置、代码块样式和折叠、列表增强样式、标题样式映射、表格样式等子模块。

## 设置归属与去重

- `GeneralSettings` 是活动设置的唯一所有者：面板只通过 `getModule` 读取、`updateModule` 提交，不直接创建存储或保存。父层统一归一化、延迟应用与串行落盘，最后一次修改生效。
- 活动槽为 `document-font-settings`、`codeblock-settings`、`heading-settings`、`list-style-settings`、`table-style-settings`、`tabpin-settings`、`doc-count-settings`、`highlight-settings`。默认值与数值边界集中在 `settingsModules.ts`。
- `font-settings`、`list-settings`、`appearance-settings` 已退役，不再参与活动设置。数据与注册表条目保留，供回滚和备份查看；旧 `list-settings.css` 以“新兼容槽不存在”为标记一次性迁入 `legacy-list-css-settings`，只编译用户手写 CSS，不读取其他旧结构化字段，失败时下次启动可重试。
- 字体族、字号、行高、字重由思源原生编辑器设置负责；代码语法着色、字体、换行、连字符和行号也由思源负责。插件文档字体仅保留字间距、段间距，并让代码块排除字间距继承；代码块外观只设置外框背景、边框、圆角和阴影这些 CSS 变量，不覆盖 `.hljs`、代码正文或行号列的排版。
- 长代码折叠由 `CodeBlockCollapseController` 管理：只在 `.protyle-action` 中放一个独立按钮，通过类名和 `--gs-code-max-height` 限制 `.hljs` 高度，保留原生横向滚动。观察器、动画帧和按钮都由控制器释放，不再注入 `<script>`、监听全局文档事件或写行内 `max-height`。
- 标题自定义默认关闭；关闭时不生成任何标题或文档标题 CSS。开启后仅保留颜色、尺寸、居中以及不会伪装成层级编号的装饰标记；思源 `headingNumber`/`headingNumberFormat` 是编号的唯一来源。自定义标记在写入 `content` 前转义，颜色和数值在归一化时校验，标题规则不再使用 `!important` 压过单块行内样式。
- 样式使用插件自有样式节点，不使用思源全局设置或用户代码片段接口。正常启动、修改和卸载不会写入 `/api/setting/*` 或用户片段列表。

## 内置字体（文档字体设置）

- **内置字体**（随插件分发，无需系统安装）：
  | 字体 | 文件 | 体积 | 许可证 |
  | --- | --- | --- | --- |
  | 霞鹜文楷（LXGW WenKai） | `LXGWWenKai-Regular.ttf` | 约 25.5MB | SIL OFL 1.1 |
  | 新晰黑 Code（NeoXiHei Code） | `NeoXiHeiCode-Regular.ttf` | 约 8.3MB | IPA Font License v1.0 |
- **文件位置**：`src/features/generalSettings/assets/fonts/`，构建时经 `viteStaticCopy`（带 `rename: { stripBase: true }`）复制到插件 `assets/fonts/` 目录，并同步携带 `OFL.txt`（霞鹜文楷）与 `License.txt`（新晰黑）许可证。
- **加载方式**：`GeneralSettings.init()` 调用 `injectBuiltinFont(plugin.assetsPath)` 循环注入 `@font-face`，`src` 指向 `${assetsPath}/fonts/<文件名>`。
- **生效条件**：在「文档字体设置」预设下拉中选择「霞鹜文楷 (LXGW WenKai)」或「新晰黑 Code (NeoXiHei)」即可，无需在系统安装字体；系统已安装同名字体时优先使用系统字体。
- **注意事项**：字体文件会显著增加插件包体积（合计约 33.8MB）；若不再需要某字体可删除 `assets/fonts/` 下对应文件与许可证，并同步移除 `vite.config.ts` 中对应的 `viteStaticCopy` target 与 `styles.ts` 的 `BUILTIN_FONTS` 数组对应条目。

## 平台支持

移动端可用。窄屏适配：设置页左右分栏改为「顶部横向分类 + 下方内容」，避免 150px 固定侧栏把表单压到不可用宽度；
三列/两列设置网格在窄屏自动收敛为单列。
