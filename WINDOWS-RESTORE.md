# MandarinSpark Windows 桌面项目快照

本快照基于 3854ef59，另存了项目根目录的三个 Windows 入口、配套的本机脚本和历史验收报告。历史报告里的测试数字和分支状态只适用于报告当时的版本。

## 还原已有环境

1. 将本目录放到本机可写路径。准备 Git、Node.js 26.15.1、npm 12.2.3、JDK 27、PowerShell 7、MySQL 26.10.0.1 和 FFmpeg。将命令行工具加入 PATH。后端通过 Maven Wrapper 构建。
2. 从单独保存的私密备份还原本机数据库、配置和上传内容。仓库没有包含本机密码或数据库。请勿把这类文件提交到 Git。
3. 三个 cmd 入口使用 %LOCALAPPDATA%\MandarinSpark 下的脚本。windows-local 里留有这些脚本的副本。已有完整恢复包时使用恢复包内配套的版本。手动还原时应核对 mysql\my.ini 中的安装路径和数据目录，确保指向已恢复的本地副本。
4. 配置好环境后在项目目录运行 Start-MandarinSpark.cmd。首次运行需要下载依赖。浏览器地址为 http://127.0.0.1:5175/ 。用 Stop-MandarinSpark.cmd 停止本地实例。Configure-MandarinSpark.cmd 用于设置本机外部服务。

## 只验证源码

使用独立的干净副本，按 [QA 指南](qa/README.md) 准备 Python 3.14 等测试工具。验证不需要真实服务密钥。请勿在携带真实配置或数据的目录内运行隔离测试。
