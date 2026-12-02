# 分叉功能与升级说明

[English](../../guide/fork.md)

本分叉将上游 `v0.24.0` 源码集成到 `0.24.x` 稳定线。版本号不表示已发布安装包或通过平台验收。实际可下载的安装包见[分叉发布页](https://github.com/yous1r/PI-Desktop/releases)；分叉的标签发布跳过 macOS，官方上游的签名 macOS 包单独发布。见[发布手册（英文）](/spec/06-delivery/06-release-runbook)。

## 升级数据

请保留原数据目录及备份。Rust Host 原地将 SQLite 升至 [v36（英文）](/spec/03-runtime/04-data-storage#schema-27-through-36-upgrade-chain)。先前的分叉可能直接将 v27 升至 v29，跳过了项目路径修复；本次升级必须补做修复，并保留已有模式运行、会话、计划任务和项目记忆。升级失败时保留备份，并使用兼容的 Host 重试；不要手工降低版本号或重置数据。

## 使用分叉功能

- **悬浮个人待办：** 从顶部工具栏或托盘打开全局看板。展开置顶窄条后可以修改标题与多行备注，复制、完成或删除条目。它不依赖会话，保存成功以 Host 确认为准。[设计决定（英文）](/adr/global-floating-personal-todos)
- **SSH 工作区与终端：** 打开远程工作区时按需准备 Host。Desktop 使用全局代理下载并验证与自己版本一致的分叉包，再通过 SSH 上传。升级需要 Host 空闲，保留现有设备和数据；切换项目不会将已打开的终端标签重定向到其他主机或目录。[按需准备（英文）](/adr/remote-host-on-demand-preparation) · [工作区执行（中文）](/zh-CN/spec/07-plugins/20-workspace-execution)
- **用户 MCP 私有 CA：** 在特定 HTTPS MCP 服务的编辑页配置 PEM CA。信任只附加到该端点，仍检查证书与主机名。清除 CA 可恢复默认信任。[设计决定（英文）](/adr/user-mcp-private-ca)
- **模式与 Goal：** 模式包、完成报告、暂停、恢复和计时与旧版 `mode.md` 兼容。新的 Goal 优先使用显式且有效的 `goalBudget`；未设定时使用解析后的模式定义预算。Host 无人值守续轮对全部阶段模式（包括 Goal）将 Auto 限制为 Accept edits。用户发起或明确批准的轮次仍受较窄的逐轮权限限制，包括局域网 WebUI。[模式决定（英文）](/adr/mode-definitions) · [逐轮权限（英文）](/adr/turn-permission-ceiling)

## 插件集成

参见[插件开发指南](/zh-CN/plugin-development)、[所属扩展服务与托管连接](/zh-CN/spec/07-plugins/19-owned-extension-services)及[工作区执行与 MCP 部署位置](/zh-CN/spec/07-plugins/20-workspace-execution)。插件必须探测能力，且只能得到所属会话和工作区允许的权限。远程原生执行需要按 Host 和包单独授权；凭据、模型和会话存储留在 Desktop。断开连接后不要重放结果不确定的修改。

## 旧版中文规格

英文规格是当前的正式参考，现行用例按领域分在 [E2E 测试目录（英文）](/spec/06-delivery/04-e2e-test-plan#scenario-catalogs)。以下固定链接保留集成前已有的中文正文供查阅，包括已被上游改组的页面。这些历史译文不代表当前契约，尤其是旧版本号、Goal 权限、索引编号及验证结果。

- [远程 Agent 控制目标架构](https://github.com/yous1r/PI-Desktop/blob/e977efc96b6b735aeef5066a0b66c6565ad5691f/docs/zh-CN/spec/02-architecture/05-remote-agent-control.md)
- [01. IPC 协议](https://github.com/yous1r/PI-Desktop/blob/e977efc96b6b735aeef5066a0b66c6565ad5691f/docs/zh-CN/spec/03-runtime/01-ipc-protocol.md)
- [02. Agent 运行时](https://github.com/yous1r/PI-Desktop/blob/e977efc96b6b735aeef5066a0b66c6565ad5691f/docs/zh-CN/spec/03-runtime/02-agent-runtime.md)
- [03. 工具和权限](https://github.com/yous1r/PI-Desktop/blob/e977efc96b6b735aeef5066a0b66c6565ad5691f/docs/zh-CN/spec/03-runtime/03-tools-and-permissions.md)
- [04. 数据存储（架构 v27）](https://github.com/yous1r/PI-Desktop/blob/e977efc96b6b735aeef5066a0b66c6565ad5691f/docs/zh-CN/spec/03-runtime/04-data-storage.md)
- [06. 主机 RPC 协议](https://github.com/yous1r/PI-Desktop/blob/e977efc96b6b735aeef5066a0b66c6565ad5691f/docs/zh-CN/spec/03-runtime/06-host-rpc-protocol.md)
- [07. 进程模型](https://github.com/yous1r/PI-Desktop/blob/e977efc96b6b735aeef5066a0b66c6565ad5691f/docs/zh-CN/spec/03-runtime/07-process-model.md)
- [06. 设置信息架构](https://github.com/yous1r/PI-Desktop/blob/e977efc96b6b735aeef5066a0b66c6565ad5691f/docs/zh-CN/spec/04-ux/06-settings-ia.md)
- [08. 组件规格](https://github.com/yous1r/PI-Desktop/blob/e977efc96b6b735aeef5066a0b66c6565ad5691f/docs/zh-CN/spec/04-ux/08-component-spec.md)
- [远程 Agent 控制安全规格](https://github.com/yous1r/PI-Desktop/blob/e977efc96b6b735aeef5066a0b66c6565ad5691f/docs/zh-CN/spec/05-security/02-remote-control-security.md)
- [04. E2E 测试 Plan](https://github.com/yous1r/PI-Desktop/blob/e977efc96b6b735aeef5066a0b66c6565ad5691f/docs/zh-CN/spec/06-delivery/04-e2e-test-plan.md)
- [06. 桌面发布手册](https://github.com/yous1r/PI-Desktop/blob/e977efc96b6b735aeef5066a0b66c6565ad5691f/docs/zh-CN/spec/06-delivery/06-release-runbook.md)
- [02. 插件Manifest Schema](https://github.com/yous1r/PI-Desktop/blob/e977efc96b6b735aeef5066a0b66c6565ad5691f/docs/zh-CN/spec/07-plugins/02-plugin-manifest-schema.md)
- [03. 插件 API](https://github.com/yous1r/PI-Desktop/blob/e977efc96b6b735aeef5066a0b66c6565ad5691f/docs/zh-CN/spec/07-plugins/03-plugin-api.md)
- [05. 插件生命周期](https://github.com/yous1r/PI-Desktop/blob/e977efc96b6b735aeef5066a0b66c6565ad5691f/docs/zh-CN/spec/07-plugins/05-plugin-lifecycle.md)
- [13. 插件权限矩阵](https://github.com/yous1r/PI-Desktop/blob/e977efc96b6b735aeef5066a0b66c6565ad5691f/docs/zh-CN/spec/07-plugins/13-plugin-permissions-matrix.md)
- [16. 受信任扩展](https://github.com/yous1r/PI-Desktop/blob/e977efc96b6b735aeef5066a0b66c6565ad5691f/docs/zh-CN/spec/07-plugins/16-trusted-extensions.md)
- [插件系统](https://github.com/yous1r/PI-Desktop/blob/e977efc96b6b735aeef5066a0b66c6565ad5691f/docs/zh-CN/spec/07-plugins/README.md)
- [决策日志](https://github.com/yous1r/PI-Desktop/blob/e977efc96b6b735aeef5066a0b66c6565ad5691f/docs/zh-CN/spec/08-meta/decisions-log.md)
- [PI-Desktop 规格导航](https://github.com/yous1r/PI-Desktop/blob/e977efc96b6b735aeef5066a0b66c6565ad5691f/docs/zh-CN/spec/NAV.md)
