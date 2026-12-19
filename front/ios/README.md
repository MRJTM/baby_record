# 宝宝成长记 · iOS

SwiftUI + WKWebView，面向 iOS 17 及以上。当前为 Mac 本机调试，模拟器访问 `http://127.0.0.1:18787`。服务不可用会显示重连入口。真机的回环地址指向手机自身，独立安装前需要配置可从手机访问的 HTTPS 后端。

1. 在 `../../backend` 启动 `npm run dev`，已启动则可复用。
2. 确保安装了 iOS Simulator 运行时。首次没有运行时可用 `xcodebuild -downloadPlatform iOS`。
3. 在本目录运行 `./run-simulator.zsh`。脚本只选择 iPhone 14 Pro Max，已存在则复用。Xcode 27 的模拟器窗口由 DeviceHub 提供。
4. 工程已生成。仅修改 `project.yml` 后需要执行 `xcodegen generate`。

Bundle ID 为 `com.wujianshi.babyrecord`。Web 资源由本地服务提供，修改页面后重新启动 App 即可。
