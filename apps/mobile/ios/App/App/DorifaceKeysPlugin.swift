import Capacitor
import LocalAuthentication

/// `DorifaceKeys` (#707): keeps the page's identity keys behind Face ID, Touch ID or the passcode, asked once as the app
/// opens. The page shows a rejected call's message, so no message here may hold key bytes.
@objc(DorifaceKeysPlugin)
public class DorifaceKeysPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "DorifaceKeysPlugin"
    public let jsName = "DorifaceKeys"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "unlock", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "save", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise),
    ]

    private let keys = IdentityKeys()
    /// Capacitor calls each method on a queue of its own choosing, and the prompt answers on another.
    private let queue = DispatchQueue(label: "dev.omo.doriface.identity-keys")

    @objc func unlock(_ call: CAPPluginCall) {
        let context = LAContext()
        var reason: NSError?
        if context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &reason) {
            context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "Unlock Doriterm") { allowed, error in
                if allowed { return self.open(call, context, hasPasscode: true) }
                switch (error as? LAError)?.code {
                // Closed by the person, or by the system as another app came to the front: neither is a failure.
                case .userCancel, .systemCancel, .appCancel: call.resolve(["unlocked": false])
                default: call.reject(error?.localizedDescription ?? "The phone did not unlock.")
                }
            }
        } else if (reason as? LAError)?.code == .passcodeNotSet {
            open(call, context, hasPasscode: false)
        } else {
            call.reject(reason?.localizedDescription ?? "This phone's lock could not be read.")
        }
    }

    private func open(_ call: CAPPluginCall, _ context: LAContext, hasPasscode: Bool) {
        attempt(call) { ["unlocked": true, "keys": try self.keys.unlock(context, hasPasscode: hasPasscode)] }
    }

    @objc func save(_ call: CAPPluginCall) {
        guard let name = call.getString("name"), let key = call.getString("key") else { return call.reject("no key to save") }
        attempt(call) {
            try self.keys.save(name, key)
            return [:]
        }
    }

    @objc func remove(_ call: CAPPluginCall) {
        guard let name = call.getString("name") else { return call.reject("no key named") }
        attempt(call) {
            try self.keys.save(name, nil)
            return [:]
        }
    }

    private func attempt(_ call: CAPPluginCall, _ work: @escaping () throws -> PluginCallResultData) {
        queue.async {
            do { call.resolve(try work()) } catch {
                call.reject("This phone's key store could not be opened (\((error as NSError).code)).")
            }
        }
    }
}
