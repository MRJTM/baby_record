# 宝宝成长记 · 家庭网页版

Vercel 的 Git 集成使用仓库根目录。根目录 vercel.json 配置依赖安装、构建和同源 API 路由。若需手动部署，运行 `node deploy/prepare.mjs` 生成独立临时目录，再从该目录部署。白名单仅包括公开网页文件、Serverless 入口、必要的后端源码、数据库 CA、依赖清单及 Vercel 配置。不要上传整个 life 或 baby_record 目录、.env、本地 JSON 或旧照片。

Node.js 26，Vercel Function 放在数据库所在区域。将以下值配置到独立项目的服务端生产环境，不在网页或版本库中填写值。

- BABY_DB_HOST 使用该项目的 Supabase IPv4 事务池主机名。程序会选择 6543 端口。
- BABY_DB_PROJECT 使用当前项目 ref。角色为 baby_record_api。
- BABY_DB_PASSWORD、DEEPSEEK_API_KEY 用私密变量，来自本机 backend/.env，不要输出或用明文命令行参数传递。
- BABY_INVITE_CODE 使用独立随机的家庭注册邀请码，至少 12 位。它与旧资料的一次性导入码用途不同。
- DEEPSEEK_MODEL 可选。

托管模式要求家庭邀请码，Cookie 开启 Secure，账号和聊天都使用相同的数据库。上线检查应包含服务状态、无邀请码注册被拒绝、合法注册、创建宝宝、对话生成记录、登出重登、旧会话失效、主屏幕图标和断网提示。临时测试账号按精确 ID 清理。部署目录不持久保存密钥。
