import SwiftUI
import WebKit
import CoreHaptics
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
        controller.stopMotion()
        for name in ["piRemotePull", "piRemotePullMotion", "piRemoteMicrophone"] {
            controller.browser.configuration.userContentController.removeScriptMessageHandler(forName: name)
        }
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
    private var keyboardFrame = CGRect.zero
    private let feedback = UISelectionFeedbackGenerator()
    private var lastTick: TimeInterval = -.infinity
    private var engine: CHHapticEngine?
    private var motion: CHHapticAdvancedPatternPlayer?
    private var pauseTimer: Timer?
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
        UIApplication.shared.applicationSupportsShakeToEdit = false
        browser.scrollView.contentInsetAdjustmentBehavior = .never
        if traitCollection.userInterfaceIdiom == .pad {
            browser.keyboardLayoutGuide.followsUndockedKeyboard = true
            browser.keyboardLayoutGuide.usesBottomSafeArea = false
            NotificationCenter.default.addObserver(self, selector: #selector(fitKeyboard),
                                                   name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        }
        browser.navigationDelegate = self
        browser.uiDelegate = self
        browser.addQuoteMenu = { [weak self] in self?.addQuoteMenu($0) }
        browser.configuration.userContentController.add(self, name: "piRemotePull")
        browser.configuration.userContentController.add(self, name: "piRemoteMicrophone")
        if CHHapticEngine.capabilitiesForHardware().supportsHaptics, let engine = try? CHHapticEngine() {
            self.engine = engine
            engine.playsHapticsOnly = true
            engine.isAutoShutdownEnabled = true
            engine.resetHandler = { [weak self] in Task { @MainActor in self?.stopMotion() } }
            browser.configuration.userContentController.add(self, name: "piRemotePullMotion")
            NotificationCenter.default.addObserver(self, selector: #selector(stopMotion), name: UIApplication.willResignActiveNotification, object: nil)
        }
        guard let origin else {
            var config = UIContentUnavailableConfiguration.empty()
            config.text = "No Pi Remote host configured"
            config.secondaryText = "Build with PI_REMOTE_ORIGIN set to your HTTPS tunnel address."
            contentUnavailableConfiguration = config
            return
        }
        browser.load(URLRequest(url: origin))
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        if traitCollection.userInterfaceIdiom == .pad { fitKeyboard() }
    }

    @objc private func fitKeyboard() {
        let frame = browser.keyboardLayoutGuide.layoutFrame
        guard frame != keyboardFrame, trusted(browser.url) else { return }
        keyboardFrame = frame
        browser.callAsyncJavaScript("""
            const app = document.getElementById('app'), composer = document.getElementById('composer');
            if (!app || !composer) return;
            window.composerObserver?.disconnect();
            if (!keyboardHeight) { app.style.maxHeight = ''; return; }
            const fit = () => {
                const rect = composer.getBoundingClientRect();
                const restingTop = innerHeight - (app.getBoundingClientRect().bottom - rect.top);
                const overlaps = rect.width && left < rect.right && right > rect.left && bottom > restingTop;
                app.style.maxHeight = overlaps ? `${keyboardTop}px` : '';
            };
            window.composerObserver = new ResizeObserver(fit);
            window.composerObserver.observe(composer);
            fit();
            """, arguments: ["left": frame.minX, "right": frame.maxX, "keyboardTop": frame.minY,
                              "bottom": frame.maxY, "keyboardHeight": frame.height], in: nil, in: .defaultClient)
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
        guard message.frameInfo.isMainFrame, trusted(address.url), trusted(browser.url),
              browser.window?.windowScene?.activationState == .foregroundActive else { return }
        if message.name == "piRemoteMicrophone", message.body as? String == "denied" {
            guard presentedViewController == nil else { return }
            let alert = UIAlertController(title: "Allow microphone access for dictation",
                                          message: "Turn on Microphone for Pi Remote in Settings, then tap the mic again.",
                                          preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
            alert.addAction(UIAlertAction(title: "Open Settings", style: .default) { _ in
                UIApplication.shared.open(URL(string: UIApplication.openSettingsURLString)!)
            })
            present(alert, animated: true)
            return
        }
        if message.name == "piRemotePullMotion", let progress = message.body as? Double, (0...1).contains(progress) {
            if progress == 0 { stopMotion() } else { updateMotion(Float(progress)) }
            return
        }
        guard message.name == "piRemotePull", message.body as? String == "tick" else { return }
        let now = ProcessInfo.processInfo.systemUptime
        guard now - lastTick >= 0.025 else { return }
        lastTick = now
        feedback.selectionChanged()
        feedback.prepare()
        #if DEBUG && targetEnvironment(simulator)
        Logger(subsystem: "PiRemote", category: "Pull").debug("Native selection tick")
        #endif
    }

    private func updateMotion(_ progress: Float) {
        guard let engine else { return }
        let now = ProcessInfo.processInfo.systemUptime
        guard now - lastTick >= 1.0 / 60 else { return }
        lastTick = now
        do {
            if motion == nil {
                try engine.start()
                let event = CHHapticEvent(eventType: .hapticContinuous, parameters: [
                    .init(parameterID: .hapticIntensity, value: 0.45),
                    .init(parameterID: .hapticSharpness, value: 0.12),
                    .init(parameterID: .attackTime, value: 0.08)
                ], relativeTime: 0, duration: 30)
                let player = try engine.makeAdvancedPlayer(with: CHHapticPattern(events: [event], parameters: []))
                player.loopEnabled = true
                motion = player
                try player.start(atTime: CHHapticTimeImmediate)
                let timer = Timer(timeInterval: 0.12, target: self, selector: #selector(stopMotion), userInfo: nil, repeats: false)
                RunLoop.main.add(timer, forMode: .common)
                pauseTimer = timer
            }
            try motion?.sendParameters([.init(parameterID: .hapticIntensityControl, value: 0.4 + 0.6 * progress, relativeTime: 0)], atTime: CHHapticTimeImmediate)
            pauseTimer?.fireDate = Date(timeIntervalSinceNow: 0.12)
        } catch { stopMotion() }
    }

    @objc func stopMotion() {
        pauseTimer?.invalidate(); pauseTimer = nil
        try? motion?.stop(atTime: CHHapticTimeImmediate); motion = nil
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
