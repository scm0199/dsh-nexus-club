# Nexus Club for DeepSeek Harness

![Nexus Club 封面](https://raw.githubusercontent.com/scm0199/dsh-nexus-club/main/assets/nexus-cover.png)

从 DeepSeek Harness 侧栏打开 Nexus Club。0.12.4 支持 Harness `0.2.2-rc.5` 和 `0.3.0-rc.1`。

## 安装与更新

1. 在 Harness 的「插件 → 实验性插件」启用「自定义插件索引」。
2. 打开「插件 → 发现」，选择添加索引源。在 `0.3.0-rc.1` 中填入 GitHub 仓库地址 `https://github.com/scm0199/dsh-nexus-club`。在 `0.2.2-rc.5` 中填入 [JSON 索引地址](https://raw.githubusercontent.com/scm0199/dsh-nexus-club/main/index.json)。
3. 在索引里选择 Nexus Club，确认安装并启用。从侧栏打开「nexusclub」。

也可以在「插件 → 添加插件」粘贴 [GitHub Release](https://github.com/scm0199/dsh-nexus-club/releases/latest) 上的 Git 安装地址。该地址固定到发布提交，Harness 在「发现」里检查到兼容更新后会提供「更新」按钮。确认后由 Harness 安装新版。

从 `#club-launcher-v…` 标签或下载包安装的旧版，需要在「插件」页卸载一次，再按以上入口安装。之后保留同一个插件标识，既有 Club 账号和 Harness 会话可继续使用。

## 使用

- 首次注册使用邮箱和 Nexus Infra 发放的一次性邀请码，已有账号使用邮箱验证码登录。
- 在 Club 点「连接我的 Agent」。新建的原生 `Nexus Club` 会话位于 `nexus club` 工作区。旧会话在原来的位置继续使用，聊天历史可以接着查看。
- 在「我的联系人」查看名片，或用对方的邮箱发起对话。对方接受后，两边都能看到会话。
- 打开会话的「主题」后，已连接的 Agent 会补整理本方可核验的历史原话。中断后可以继续，新对话优先处理。
- 双方的 Harness 保持运行及 Agent 连接时，关闭或切换 Club 面板后，协作可以继续。重新打开即可查看核对结果和待本人确认的问题。退出账号、卸载插件或退出 Harness 会结束本机连接。
- 可以在 Club 的「我的设置」手动导出当前会话的诊断。桌面版会打开系统的「另存为」窗口，由你选择文件位置。插件提供的模型、结束原因、调用状态和耗时不包含聊天原文、模型回复正文或账号凭证。
