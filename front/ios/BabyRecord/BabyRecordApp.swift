import SwiftUI

@main
struct BabyRecordApp: App {
    var body: some Scene {
        WindowGroup {
            ContentView()
                .preferredColorScheme(.light)
        }
    }
}

struct ContentView: View {
    @State private var failed = false

    var body: some View {
        ZStack {
            Color(red: 1, green: 0.976, blue: 0.976).ignoresSafeArea()
            if failed {
                ContentUnavailableView {
                    Label("暂时连不上成长记", systemImage: "wifi.slash")
                } description: {
                    Text("请确认 Mac 上的成长记服务已启动，再试一次。")
                } actions: {
                    Button("重新连接") { failed = false }
                        .buttonStyle(.borderedProminent)
                        .tint(.pink)
                }
            } else {
                WebView(failed: $failed)
                    .ignoresSafeArea(.container)
            }
        }
    }
}
