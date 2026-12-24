import Foundation
import LocalAuthentication
import Security

/// The phone's identity keys (#707), all in one Keychain item of this device only. With a passcode set, the Keychain
/// gives the item out only to a context that Face ID, Touch ID or the passcode has allowed; without one there is nothing
/// to ask for. The item moves to the lock at the first unlock after a passcode is set, and iOS deletes it when the
/// passcode is taken away. The access group is named, since iOS would else pick the one the notice extension shares.
final class IdentityKeys {
    private static let service = "dev.omo.doriface.identity-keys"
    private static let locked = "locked"
    private static let open = "open"
    private static let group = Bundle.main.object(forInfoDictionaryKey: "DorifaceIdentityGroup") as? String ?? ""

    /// The keys by name, base64url, and the context that opened them: nil until an unlock, and saving is refused then.
    private var held: (keys: [String: String], context: LAContext, account: String)?

    /// Every stored key. `context` has passed the prompt when `hasPasscode`; otherwise it asks for nothing.
    func unlock(_ context: LAContext, hasPasscode: Bool) throws -> [String: String] {
        held = nil
        let account = hasPasscode ? Self.locked : Self.open
        var keys = try Self.read(account, context)
        if hasPasscode, let unprotected = try Self.read(Self.open, context) {
            if keys == nil {
                try Self.write(unprotected, account, context)
                keys = unprotected
            }
            try Self.check(SecItemDelete(Self.item(Self.open) as CFDictionary))
        }
        held = (keys ?? [:], context, account)
        return keys ?? [:]
    }

    func save(_ name: String, _ key: String?) throws {
        guard var now = held else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(errSecInteractionNotAllowed)) }
        now.keys[name] = key
        try Self.write(now.keys, now.account, now.context)
        held = now
    }

    private static func item(_ account: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
            kSecAttrAccount as String: account, kSecAttrAccessGroup as String: group,
        ]
    }

    private static func read(_ account: String, _ context: LAContext) throws -> [String: String]? {
        var query = item(account)
        query[kSecReturnData as String] = true
        query[kSecUseAuthenticationContext as String] = context
        var out: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &out)
        if status == errSecItemNotFound { return nil }
        try check(status)
        return try JSONDecoder().decode([String: String].self, from: out as? Data ?? Data())
    }

    private static func write(_ keys: [String: String], _ account: String, _ context: LAContext) throws {
        let value = [kSecValueData as String: try JSONEncoder().encode(keys)]
        var query = item(account)
        query[kSecUseAuthenticationContext as String] = context
        let status = SecItemUpdate(query as CFDictionary, value as CFDictionary)
        guard status == errSecItemNotFound else { return try check(status) }
        if account == locked {
            var error: Unmanaged<CFError>?
            guard let access = SecAccessControlCreateWithFlags(
                nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, .userPresence, &error
            ) else { throw error!.takeRetainedValue() }
            query[kSecAttrAccessControl as String] = access
        } else {
            query[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        }
        try check(SecItemAdd(query.merging(value) { _, new in new } as CFDictionary, nil))
    }

    private static func check(_ status: OSStatus) throws {
        if status != errSecSuccess { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
    }
}
