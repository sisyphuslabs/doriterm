import Capacitor
import UIKit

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
    }

    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(DorifaceKeysPlugin())
        bridge?.registerPluginInstance(DorifacePushPlugin())
        bridge?.registerPluginInstance(DorifaceShellPlugin())
    }
}
