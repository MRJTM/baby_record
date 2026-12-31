# 宝宝成长记服务

使用 Node.js 26，进入本目录后执行 `npm ci`、`npm run dev`。浏览器与 iOS 模拟器使用同一个地址 `http://127.0.0.1:18787`。仅监听本机回环地址。服务启动时既不读本地 JSON，也不会执行数据库迁移或生成演示记录。

执行 `npm test` 可验证模型空回复重试、账号、宝宝、记录与聊天隔离。模型测试使用模拟响应，数据库测试创建的临时数据会在同一事务中回滚。

启动本地服务后，可用装有 Playwright、WebKit 和 Chrome 的 Python 环境执行 `python3 tests/chat_ui.py`。通过模拟会话和消息接口验证手机输入、中文选词、发送、资料库、记录定位及布局，检查网页没有调用麦克风或请求识别模型。

通过 `python3 tests/journal_ui.py` 验证疫苗、体检和文字事项的手机布局、日期精度和编辑。运行 `npm test` 时，`journal.test.js` 使用模拟模型，`db-isolation.test.js` 在回滚事务中覆盖多条保存、重试、跨会话追问、切换宝宝及撤销。新类型写入现有 records 表的 JSON 数据，无需增表。对于重要事项的改述查询，模型可从当前宝宝最近 40 条相关文字事项的片段中选择匹配项，服务端按编号返回原文。

## 配置

- `.env` 为本机私有文件，配置项见 `.env.example`。已有配置时请保留原文件。
- `BABY_DB_HOST` 使用目标项目的 Postgres 主机。使用事务池时另设 `BABY_DB_PROJECT` 为项目 ref。通过 `supabase-ca.crt` 校验证书。服务只使用独立角色 `baby_record_api`，密码仅保存在后端。
- `DEEPSEEK_API_KEY` 与 `DEEPSEEK_MODEL` 配置对话。常规问答会使用当前宝宝的日龄、性别、统计、近期会话和本次输入。启用图片识别时，服务端将压缩图片内联发送给 DeepSeek Flash。资料问答仅使用匹配的文字，不调用联网或记账工具。不要在聊天中填写不必要的个人资料。模型不可用时会标示本地解析，仍须成功写入数据库才显示保存成功。

## 账号和存储

账号为 App 独立用户名，支持中文，长度 3–40 个字符，英文字母不区分大小写。密码长度 8–128 位，使用 Argon2id 加盐存储。采用 HttpOnly、SameSite=Strict 会话 Cookie，数据库只保存随机令牌的摘要，会话有效期 30 天。退出时撤销当前会话。当前版本没有邮件找回密码功能。

查看表时在 Table Editor 选择 `baby_record`。本项目没有改动 public 业务表或 Supabase Auth。初始化 SQL 在 `../supabase/migrations/`，不要在已初始化的项目上重复执行。新环境需由数据库管理员单独为新建的专用角色启用 LOGIN 并设置随机密码。

数据库事务用 `set_config(...,true)` 传入会话摘要，由 RLS 确定账号。宝宝、记录和聊天都关联账号，记录与聊天使用包含账号和宝宝的复合外键。每轮问答与解析出的记录在同一事务提交。用户撤销记录后，问答保留，关联解除。导入在事务内消费一次性导入码并创建一份新档案，失败会回滚。

## 接口

前端同源请求带 `X-Baby-Client: 1`。登录后带 `X-Baby-Account`，服务端将它与会话确定的账号比较。写入采用 JSON。

- `POST /api/register`、`POST /api/login`、`POST /api/logout`
- `GET /api/session?baby=<id>` 查询本人档案、当前宝宝的记录与历史对话
- `POST /api/babies`、`GET /api/babies/:id`、`PUT /api/babies/:id`
- `POST /api/babies/:id/records`、`PUT /api/babies/:id/records/:record`、`DELETE /api/babies/:id/records/:record`
- `POST /api/babies/:id/agent` 传入当前消息、会话 UUID 和本轮 UUID
- `POST /api/babies/:id/images` 在同一事务保存上传回执和私有 JPEG。会话只返回图片摘要与来源 ID。档案中的 `birthTime` 为可选 HH:mm，传空字符串可清除。
- `GET /api/babies/:id/images/:image` 获取图片与文字，附加 `/preview` 获取缩略图。识别使用 `POST .../:image/recognize`，仅允许已启用的图片。识别、修改（PUT）、删除（DELETE）都要提交当前 revision，避免异步覆盖手动更正。
- `POST /api/import` 使用一次性导入码
- `GET /api/health` 仅报告服务是否启动

本地版仅供 Mac 调试。手机 PWA 使用 HTTPS 同源部署，无需签名。部署包、邀请码和密钥说明见 `../deploy/README.md`。公开推广前应增加分布式限流、账号恢复和正式的隐私告知。

## 小漪的工具调度

每条消息在 `agent.js` 创建独立的工具集合。服务端固定账号、宝宝、对话和北京时间。常规统计、普通选课和重复播放直接调用本地工具。只读复杂查询可以交给 DeepSeek 分步选工具，每次规划最多两轮工具调用，每轮最多四个，最后一轮只回答。相同参数在本次请求内复用结果。

- `runtime.js` 提供注册、参数检查、授权、限次和缓存。新工具默认只供应用调用。模型工具需要同时声明参数、描述，并加入该次规划的允许列表。参数当前只支持必填短字符串，可用枚举缩小范围。
- `harness.js` 处理日历、记录统计、月龄、最新生长测量、接种和体检摘要、公开指南。私人问题的联网步骤只接收预设主题。未指定具体天数的“最近几天”按近 3 天展示。
- `coach.js` 将月龄、家长明确提到的兴趣标签和问题要求的统计组合起来。选课工具只接收本轮符合条件的课程编号。步骤、时间码和播放入口由应用生成，播放时单独验证登录状态。
- 图片资料、原文回忆、日常事件、尿布、重要事项和生长测量由应用专用工具处理。模型不能直接读写数据库。事件草稿经校验后由 `server.js` 与对话一起提交。

在本目录执行 `node --test tests/runtime.test.js tests/harness.test.js tests/lessons.test.js` 可离线验证权限、重复调用、跨日统计、混合问答和换课。
