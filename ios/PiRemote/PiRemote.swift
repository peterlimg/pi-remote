import SwiftUI
import WebKit
import os

@main
struct PiRemoteApp: App {
    var body: some Scene {
        WindowGroup { ChatWindow().ignoresSafeArea() }
    }
}

private struct ChatWindow: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> ChatController { ChatController() }
    func updateUIViewController(_ controller: ChatController, context: Context) {}
    static func dismantleUIViewController(_ controller: ChatController, coordinator: ()) {
        controller.browser.configuration.userContentController.removeScriptMessageHandler(forName: "piRemotePull")
    }
}

private final class ChatWebView: WKWebView {
    var addQuoteMenu: ((UIMenuBuilder) -> Void)?

    override func buildMenu(with builder: UIMenuBuilder) {
        super.buildMenu(with: builder)
        if builder.system == .context { addQuoteMenu?(builder) }
    }
}

private final class ChatController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    let browser: ChatWebView = {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.userContentController.addUserScript(WKUserScript(
            source: "document.getElementById('quote-selection')?.style.setProperty('display', 'none')",
            injectionTime: .atDocumentEnd, forMainFrameOnly: true, in: .defaultClient))
        return ChatWebView(frame: .zero, configuration: config)
    }()
    private let feedback = UISelectionFeedbackGenerator()
    private var lastTick: TimeInterval = -.infinity
    private let origin: URL? = {
        #if DEBUG && targetEnvironment(simulator)
        if let value = ProcessInfo.processInfo.environment["PI_REMOTE_FIXTURE_PORT"], let port = UInt16(value) {
            return URL(string: "http://127.0.0.1:\(port)")
        }
        #endif
        guard let value = Bundle.main.object(forInfoDictionaryKey: "PiRemoteOrigin") as? String,
              let url = URL(string: value), url.scheme == "https", url.host?.isEmpty == false,
              url.user == nil, url.password == nil, url.query == nil, url.fragment == nil,
              url.path.isEmpty || url.path == "/" else { return nil }
        return url
    }()

    override func loadView() { view = browser }

    override func viewDidLoad() {
        super.viewDidLoad()
        browser.scrollView.contentInsetAdjustmentBehavior = .never
        browser.navigationDelegate = self
        browser.uiDelegate = self
        browser.addQuoteMenu = { [weak self] in self?.addQuoteMenu($0) }
        browser.configuration.userContentController.add(self, name: "piRemotePull")
        guard let origin else {
            var config = UIContentUnavailableConfiguration.empty()
            config.text = "No Pi Remote host configured"
            config.secondaryText = "Build with PI_REMOTE_ORIGIN set to your HTTPS tunnel address."
            contentUnavailableConfiguration = config
            return
        }
        browser.load(URLRequest(url: origin))
    }

    private func addQuoteMenu(_ builder: UIMenuBuilder) {
        let quote = UIDeferredMenuElement.uncached { [weak self] complete in
            guard let self, trusted(browser.url) else { complete([]); return }
            browser.evaluateJavaScript("document.getElementById('quote-selection')?.hidden === false") { available, _ in
                guard available as? Bool == true else { complete([]); return }
                complete([UIAction(title: "Quote") { [weak self] _ in
                    guard let self, trusted(browser.url) else { return }
                    browser.evaluateJavaScript("document.getElementById('quote-selection')?.click()")
                }])
            }
        }
        builder.insertChild(UIMenu(options: .displayInline, children: [quote]), atStartOfMenu: .root)
    }

    private func trusted(_ url: URL?) -> Bool {
        guard let url, let origin else { return false }
        let defaultPort = origin.scheme == "https" ? 443 : 80
        return url.scheme == origin.scheme && url.host?.lowercased() == origin.host?.lowercased() &&
            (url.port ?? defaultPort) == (origin.port ?? defaultPort) && url.user == nil && url.password == nil
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        let source = message.frameInfo.securityOrigin
        var address = URLComponents()
        address.scheme = source.protocol; address.host = source.host
        if source.port > 0 { address.port = source.port }
        guard message.name == "piRemotePull", message.body as? String == "tick", message.frameInfo.isMainFrame,
              trusted(address.url), trusted(browser.url),
              browser.window?.windowScene?.activationState == .foregroundActive else { return }
        let now = ProcessInfo.processInfo.systemUptime
        guard now - lastTick >= 0.025 else { return }
        lastTick = now
        feedback.selectionChanged()
        feedback.prepare()
        #if DEBUG && targetEnvironment(simulator)
        Logger(subsystem: "PiRemote", category: "Pull").debug("Native selection tick")
        #endif
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url
        if action.targetFrame != nil && trusted(url) { decisionHandler(.allow); return }
        decisionHandler(.cancel)
        if action.navigationType == .linkActivated, action.sourceFrame.isMainFrame,
           let url, ["https", "http"].contains(url.scheme) { UIApplication.shared.open(url) }
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        guard trusted(response.response.url) else { decisionHandler(.cancel); return }
        if response.isForMainFrame, let http = response.response as? HTTPURLResponse, http.statusCode >= 400 {
            decisionHandler(.cancel); unavailable(); return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        contentUnavailableConfiguration = nil
        feedback.prepare()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { unavailable() }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { unavailable() }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { unavailable() }

    private func unavailable() {
        var config = UIContentUnavailableConfiguration.empty()
        config.text = "Can’t reach Pi Remote"
        config.secondaryText = "Check your connection and that the tunnel is running."
        config.button.title = "Try again"
        config.buttonProperties.primaryAction = UIAction { [weak self] _ in
            guard let self, let origin else { return }
            contentUnavailableConfiguration = nil
            browser.load(URLRequest(url: origin))
        }
        contentUnavailableConfiguration = config
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        guard frame.isMainFrame, trusted(webView.url), presentedViewController == nil else { completionHandler(false); return }
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "Continue", style: .default) { _ in completionHandler(true) })
        present(alert, animated: true)
    }
}
