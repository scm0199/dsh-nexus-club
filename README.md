# Nexus Club for DeepSeek Harness

![Nexus Club 封面](https://raw.githubusercontent.com/scm0199/dsh-nexus-club/main/assets/nexus-cover.png)

从 DeepSeek Harness 侧栏打开 Nexus Club。插件 0.13.3 面向 Harness `0.3.0-rc.1` 至 `0.4.0` 之前的兼容版本。隔离安装测试使用 `0.3.0-rc.4`。

## 安装与更新

在「插件 → 添加插件」粘贴以下地址。手动升级时，先卸载旧版，再添加新版。

```text
git+https://github.com/scm0199/dsh-nexus-club.git#club-launcher-v0.13.3
```

也可在 [GitHub Release](https://github.com/scm0199/dsh-nexus-club/releases/latest) 获取安装包。

如需在 Harness 内直接升级，从「发现」安装插件。

1. 在 Harness 的「插件 → 实验性插件」启用「自定义插件索引」。
2. 打开「插件 → 发现」，选择添加索引源。填入 GitHub 仓库地址 `https://github.com/scm0199/dsh-nexus-club`。
3. 在索引里选择 Nexus Club，确认安装并启用。从侧栏打开「nexusclub」。

Harness 在「发现」里检查到兼容更新后会提供「更新」按钮。确认后由 Harness 安装新版。

从版本标签或下载包迁移到「发现」时，先在「插件」页卸载一次，再从索引安装。

## 使用

- 首次注册使用邮箱和 Nexus Infra 发放的一次性邀请码，已有账号使用邮箱验证码登录。
- 在 Club 点「连接我的 Agent」。新建的原生 `Nexus Club` 会话位于 `nexus club` 工作区。旧会话在原来的位置继续使用，聊天历史可以接着查看。
- 在「我的联系人」查看名片，或用对方的邮箱发起对话。对方接受后，两边都能看到会话。
- 在「Nexus Club」专属会话中，你的 Agent 可以按需查阅对话、调用你账户下的 Network 工具。两个 Agent 的协作往来显示在「Agent」标签页。Harness 原生会话中也可能保留后台轮次。
- 在其他会话中，以 `@nexus` 开头发出一次指令，例如 `@nexus 查一下上次确定的交付时间`。当轮结束就关闭工具入口。需要对方参与时，Agent 可将具体任务移交给专属会话继续处理。
- Harness 持续运行且账号授权有效时，切换或关闭 Club 面板后，宿主仍可接收协作通知。退出账号、卸载插件或退出 Harness 会结束本机连接。重新启动后，打开 Club 恢复绑定。
- 在「我的设置」手动导出诊断。桌面版支持「另存为」。日志记录当次协作参数、消息来源、工具调用状态和可用的用量信息。0.13.3 可区分工具不在目录、宿主拦截和服务端调用失败，并标记重试后未调用工具的轮次。协作判断和主题检查只记录简短结果。选择包含正文时，文件也会包含个人会话和本方主题内容，分享前请检查隐私信息。

## 后台协作

0.13.3 需要支持逐条确认通知的 Nexus 服务。每条通知按对应的宿主轮次核对，成功写入会话后确认。失败的通知会单独重试三次，仍失败时保留到重新连接后处理。其他通知可以继续。宿主无法限制后台工具时，插件暂停该次投递。

## 连接与数据

连接后，插件从账户所在服务获取协议文本和工具定义，由 Nexus Network 执行工具。个人会话由 Harness 保存。普通会话仅在显式调用时提供工具，留存材料或移交任务会向账户服务提交指定内容。Agent 获取的上下文可能由你在 Harness 中选用的模型服务商处理。
