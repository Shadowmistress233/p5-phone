import SwiftUI
import UIKit
import WebKit

extension UIColor {
    static let p5Background = UIColor(red: 11.0 / 255, green: 11.0 / 255, blue: 15.0 / 255, alpha: 1)
}

@MainActor
final class P5SelectableWebView: WKWebView {
    var hasSnsBubbleSelection = false
    var onSelectionAction: ((String) -> Void)?

    override func buildMenu(with builder: any UIMenuBuilder) {
        super.buildMenu(with: builder)
        guard builder.system == .context, hasSnsBubbleSelection else { return }

        let quoteAction = UIAction(
            title: "引用",
            image: UIImage(systemName: "quote.opening")
        ) { [weak self] _ in
            self?.onSelectionAction?("quote")
        }
        let sideChatAction = UIAction(
            title: "侧聊提问",
            image: UIImage(systemName: "bubble.left.and.text.bubble.right")
        ) { [weak self] _ in
            self?.onSelectionAction?("sidechat")
        }
        let customMenu = UIMenu(
            title: "",
            image: nil,
            identifier: UIMenu.Identifier("com.p5phone.sns.selection"),
            options: .displayInline,
            children: [quoteAction, sideChatAction]
        )

        if builder.menu(for: .standardEdit) != nil {
            builder.insertSibling(customMenu, beforeMenu: .standardEdit)
        } else {
            builder.insertChild(customMenu, atStartOfMenu: .root)
        }
    }
}

@MainActor
struct P5WebViewController: UIViewRepresentable {
    let bridge: AppBridgeController

    func makeCoordinator() -> Coordinator {
        Coordinator(bridge: bridge)
    }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(LocalAssetSchemeHandler(), forURLScheme: "p5app")
        config.userContentController.add(WeakScriptMessageHandler(bridge), name: "p5Bridge")

        let webView = P5SelectableWebView(frame: .zero, configuration: config)
        webView.onSelectionAction = { [weak bridge] action in
            bridge?.sendSelectionAction(action)
        }
        webView.isOpaque = false
        webView.backgroundColor = .p5Background
        webView.underPageBackgroundColor = .p5Background
        webView.scrollView.backgroundColor = .p5Background
        webView.scrollView.bounces = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator

        bridge.attach(webView)
        webView.load(URLRequest(url: LocalAssetSchemeHandler.entryURL))
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {}

    static func dismantleUIView(_ webView: WKWebView, coordinator: Coordinator) {
        webView.configuration.userContentController.removeScriptMessageHandler(forName: "p5Bridge")
        coordinator.bridge.detach(webView)
    }

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        let bridge: AppBridgeController

        init(bridge: AppBridgeController) {
            self.bridge = bridge
        }

        func webView(
            _ webView: WKWebView,
            decidePolicyFor action: WKNavigationAction,
            decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
        ) {
            guard let url = action.request.url else {
                decisionHandler(.cancel)
                return
            }
            // WKUIDelegate handles new-window requests.
            if action.targetFrame == nil || LocalAssetSchemeHandler.isLocal(url) {
                decisionHandler(.allow)
            } else {
                bridge.openExternalURL(url)
                decisionHandler(.cancel)
            }
        }

        func webView(
            _ webView: WKWebView,
            createWebViewWith configuration: WKWebViewConfiguration,
            for action: WKNavigationAction,
            windowFeatures: WKWindowFeatures
        ) -> WKWebView? {
            if let url = action.request.url {
                if LocalAssetSchemeHandler.isLocal(url) {
                    webView.load(action.request)
                } else {
                    bridge.openExternalURL(url)
                }
            }
            return nil
        }

        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
            bridge.resetReadiness(for: webView)
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            bridge.resetReadiness(for: webView)
            webView.load(URLRequest(url: LocalAssetSchemeHandler.entryURL))
        }
    }
}

@MainActor
private final class WeakScriptMessageHandler: NSObject, WKScriptMessageHandler {
    private weak var bridge: AppBridgeController?

    init(_ bridge: AppBridgeController) {
        self.bridge = bridge
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        bridge?.receive(message)
    }
}
