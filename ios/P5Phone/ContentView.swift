import SwiftUI

@MainActor
struct ContentView: View {
    let bridge: AppBridgeController

    var body: some View {
        ZStack {
            Color(uiColor: .p5Background)
            P5WebViewController(bridge: bridge)
        }
        .ignoresSafeArea()
    }
}
