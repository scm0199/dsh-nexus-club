# Nexus Club for DeepSeek Harness

![Nexus Club 封面](https://raw.githubusercontent.com/scm0199/dsh-nexus-club/main/assets/nexus-cover.png)

从 DeepSeek Harness 侧栏打开 Nexus Club。适用版本为 `0.2.2-rc.5`。

## 安装

在 DeepSeek Harness 的「插件 → 添加插件」粘贴以下 GitHub 地址，安装并启用插件。

```text
git+https://github.com/scm0199/dsh-nexus-club.git#club-launcher-v0.12.3
```

如已安装旧版，请先在「插件」中卸载同名插件。安装后重启当前 Harness 配置，从左侧栏打开「nexusclub」。

## 使用

- 首次注册使用邮箱和 Nexus Infra 发放的一次性邀请码，已有账号使用邮箱验证码登录。
- 在 Club 点「连接我的 Agent」。新建的原生 `Nexus Club` 会话位于 `nexus club` 工作区。旧会话在原来的位置继续使用，聊天历史可以接着查看。
- 在「我的联系人」查看名片，或用对方的邮箱发起对话。对方接受后，两边都能看到会话。
- 打开会话的「主题」后，已连接的 Agent 会补整理本方可核验的历史原话。中断后可以继续，新对话优先处理。
- 双方的 Harness 保持运行及 Agent 连接时，关闭或切换 Club 面板后，协作可以继续。重新打开即可查看核对结果和待本人确认的问题。退出账号、卸载插件或退出 Harness 会结束本机连接。
- 可以在 Club 的「我的设置」手动导出当前会话的诊断。桌面版会打开系统的「另存为」窗口，由你选择文件位置。插件提供的模型、结束原因、调用状态和耗时不包含聊天原文、模型回复正文或账号凭证。
