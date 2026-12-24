import Capacitor
import UIKit
import WebKit

/// The bridge view controller with doriface's own plugins registered and a status bar that follows the page's theme.
class MainViewController: CAPBridgeViewController {
    var statusStyle: UIStatusBarStyle = .default {
        didSet { setNeedsStatusBarAppearanceUpdate() }
    }

    override var preferredStatusBarStyle: UIStatusBarStyle { statusStyle }

    override func viewDidLoad() {
        super.viewDidLoad()
        // The web app's useEdgeSwipeBack owns leading-edge navigation; WKWebView's own gesture would pop a second time (#3593).
        webView?.allowsBackForwardNavigationGestures = false
        serveMeasurement()
    }

    /// Temporary, never merged (#706): runs the measurement's scripts in the page, because Appium finds no page to inspect.
    private func serveMeasurement() {
        let next = URLRequest(url: URL(string: "http://127.0.0.1:7799/next")!, cachePolicy: .reloadIgnoringLocalCacheData)
        var done = URLRequest(url: URL(string: "http://127.0.0.1:7799/done")!)
        done.httpMethod = "POST"
        let answerTo = done
        Task { @MainActor [weak self] in
            while true {
                do {
                    let (data, _) = try await URLSession.shared.data(for: next)
                    guard let job = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                          let id = job["id"] as? Int, let body = job["body"] as? String,
                          let args = job["args"] as? [Any], let page = self?.webView
                    else {
                        try await Task.sleep(nanoseconds: 200_000_000)
                        continue
                    }
                    var answer: [String: Any] = ["id": id]
                    do {
                        let value = try await page.callAsyncJavaScript(
                            body, arguments: ["qaArgs": args], in: nil, contentWorld: .page)
                        if let text = value as? String { answer["value"] = text }
                    } catch {
                        answer["error"] = String(describing: error)
                    }
                    let sent = try JSONSerialization.data(withJSONObject: answer)
                    _ = try await URLSession.shared.upload(for: answerTo, from: sent)
                } catch {
                    try? await Task.sleep(nanoseconds: 500_000_000)
                }
            }
        }
    }

    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(DorifacePushPlugin())
        bridge?.registerPluginInstance(DorifaceShellPlugin())
    }
}
