# 贡献指南 / Contributing

欢迎提交问题报告、文档改进和小范围代码修改。

1. 先阅读 [README.md](README.md) 的构建流程和 [SECURITY.md](SECURITY.md) 的安全边界。
2. 从最新源码建立独立开发分支，锁定依赖，避免与现有安装同时运行。
3. 为修改提供合成、可重复的测试。提交前从仓库根目录执行：

   ```powershell
   bun install --frozen-lockfile --registry https://registry.npmjs.org
   bun run prepare:electron
   ./run.ps1 test
   bun run check
   bun run build
   ```

4. 提交 PR 时说明变更目标、影响范围、测试命令及结果、已知限制。界面改动可附脱敏截图，敏感漏洞请用私密渠道报告。
5. 不要上传安装包、编译产物、依赖目录、个人会话、环境文件、API Key、证书私钥、后台配置、生产运维记录或其他非客户端资料。贡献应包含适用的许可与署名；原创贡献按本项目 MIT 许可提供。
6. 尽量保持既有 OpenCode SDK 会话架构、审批与权限边界、加密数据、安装身份及更新验证逻辑。不能通过跳过安全校验或伪造测试解决问题。
7. 不使用真实用户或付费模型测试 CI；需要在线集成验证时，另行获得明确授权并控制费用。构建安装包仅生成本地候选，不代表获得发布授权。

第三方依赖更新应一并修改锁文件，重新检查许可、安全影响及完整性校验。[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) 记录适用的第三方条款。
