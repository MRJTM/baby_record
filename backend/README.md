# 宝宝成长记服务

使用 Node.js 26，进入本目录后执行 `npm ci`、`npm run dev`。浏览器与 iOS 模拟器使用同一个地址 `http://127.0.0.1:18787`。仅监听本机回环地址。服务启动时既不读本地 JSON，也不会执行数据库迁移或生成演示记录。

执行 `npm test` 可验证模型空回复重试、账号、宝宝、记录与聊天隔离。模型测试使用模拟响应，数据库测试创建的临时数据会在同一事务中回滚。

启动本地服务后，可用安装了 Playwright、WebKit 和 Chrome 的 Python 环境执行 `python3 tests/voice_ui.py`。它模拟语音事件和历史会话，验证触屏操作、权限错误及中断恢复。实际收音和系统权限弹窗仍需真机验证。

测试本机中文识别时，先运行 `npm ci --ignore-scripts` 安装锁定的识别运行库，再启动本机服务。在 macOS 上可用以下合成音频验证连续输入、发送后再录、授权迟到和切后台。测试给麦克风输入注入 WAV，执行真实 AudioWorklet 和解码器，使用模拟账号与发送接口。

```sh
samples="$(mktemp -d)"
for text in 宝宝今天睡了多久 刚才瓶喂九十五毫升 宝宝换了一次尿布; do
  say -v Tingting -o "$samples/$text.aiff" "$text"
  ffmpeg -loglevel error -i "$samples/$text.aiff" -af 'adelay=350:all=1,apad=pad_dur=0.2' -ar 16000 -ac 1 "$samples/$text.wav"
done
python3 tests/device_voice.py "$samples"
```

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

## 小爱音箱家庭试验

仅用于[小米音箱自定义技能](https://developers.xiaoai.mi.com/documents/Home?type=%2Fapi%2Fdoc%2Frender_markdown%2FSkillAccess%2Fskill%2FCustomSkillsMain)的 HTTPS 1.0 私有调试。回调为站点同源 `POST /api/xiaoai`，无查询参数。只接收当前明确的瓶喂，例句「用宝宝成长记记录宝宝喝了一百二十毫升奶」「记录瓶喂 90 毫升」。意图需提供完整 query，奶量为数字槽位，接受 1 到 500 毫升作为试验输入范围。需实机核实当前机型、账号资质、证书和回调字段。未验证前不要提交技能上线。

1. 通过官方控制台在测试环境创建音箱技能并核对签名规范、测试事件和实际授权范围。服务端私密配置为 `XIAOAI_HOST`（主机名）、`XIAOAI_APP_ID`、`XIAOAI_KEY_ID`、`XIAOAI_SECRET`（Base64）、`XIAOAI_USER_ID`、`XIAOAI_DEVICE_ID`（这两个来自平台已确认的测试身份，不能用 IP、局域网名称代替）、`XIAOAI_ACCOUNT_ID` 和 `XIAOAI_BABY_ID`（由家庭明确选择）。任一缺失则关闭。只验证带有请求体摘要的 HMAC 版本，原始请求字节不可重编码。若缺少设备标识或签名不符合规范，停止接入并核对平台协议，不要关闭验证。
2. 在匹配的账号和宝宝下重新加载，点击宝宝头像，明确授权 1 小时。独立授权可提前关闭，网页登录状态不决定音箱授权状态。只在家人同意时打开，附近的人都能唤起技能。无需上传录音或轮询云端历史。
3. 先使用独立测试宝宝。核对音箱播报、刷新后「记录」中小爱来源和奶量、今日统计、重复回调、撤销和关闭授权后的拒绝结果。请求 ID 以聊天回执长期去重。未做音箱查询和非瓶喂记录。
