# 宝宝成长记 · 家庭网页版

Vercel 的 Git 集成使用仓库根目录。根目录 vercel.json 配置依赖安装、构建和同源 API 路由。若需手动部署，运行 `node deploy/prepare.mjs` 生成独立临时目录，再从该目录部署。白名单仅包括公开网页文件、Serverless 入口、必要的后端源码、数据库 CA、依赖清单及 Vercel 配置。不要上传整个 life 或 baby_record 目录、.env、本地 JSON 或旧照片。

Node.js 26，Vercel Function 放在数据库所在区域。将以下值配置到独立项目的服务端生产环境，不在网页或版本库中填写值。

- BABY_DB_HOST 使用该项目的 Supabase IPv4 事务池主机名。程序会选择 6543 端口。
- BABY_DB_PROJECT 使用当前项目 ref。角色为 baby_record_api。
- BABY_DB_PASSWORD、DEEPSEEK_API_KEY 用私密变量，来自本机 backend/.env，不要输出或用明文命令行参数传递。
- BABY_INVITE_CODE 使用独立随机的家庭注册邀请码，至少 12 位。它与旧资料的一次性导入码用途不同。
- DEEPSEEK_MODEL 可选。

托管模式要求家庭邀请码，Cookie 开启 Secure，账号和聊天都使用相同的数据库。上线检查应包含服务状态、无邀请码注册被拒绝、合法注册、创建宝宝、对话生成记录、登出重登、旧会话失效、主屏幕图标和断网提示。临时测试账号按精确 ID 清理。部署目录不持久保存密钥。

## 手机配置小爱音箱

应用 speaker_relay 迁移后，为家庭 Mac 和 Vercel Production 配置相同的独立 32 字节随机密钥（64 个十六进制字符），分别使用仅当前用户可读的 ~/.config/baby-record/relay.key 文件和敏感环境变量 SPEAKER_RELAY_KEY。不要提交或打印密钥。保持本机服务在 127.0.0.1:18787 运行，从仓库目录再启动 `node --env-file=backend/.env backend/speaker-worker.js`。两项服务都需保持运行，家庭网络不需要开放入站端口。更换 Mac 前先停旧中转，避免两台设备竞争处理。

手机只通过已登录的同源配置接口操作，后端按账号校验。临时消息加密并绑定账号、请求和方向，读取后删除，40 秒过期，Mac 轮询时清理过期项。控制请求为本机端点使用独立的 45 秒会话，浏览器 Cookie 不交给中转。小米服务凭据和原始对话不进消息表。只在调整配置时依赖中转，日常记录由本机进程直接写入 Supabase。关闭页面不会停止同步，重启主服务后需要重新绑定。
