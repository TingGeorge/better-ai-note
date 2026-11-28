#if os(macOS)
import BridgeCore
import Foundation
import Security

// The speech-to-text API key lives in the login Keychain as a generic password, never in
// state.json, UserDefaults or a log, and never goes back to the page.

/// What reading the saved key gave.
enum STTKeyRead: Equatable {
    case set(String)
    case notSet
    /// The Keychain would not give it (a refused or dismissed dialog, a locked Keychain): not the
    /// same as "not set", and nothing overwrites it without the user typing a new key
    case unreadable
}

/// Where the key is kept: the Keychain in the app, a fake in tests.
struct STTKeyStore {
    /// Runs off the main thread: a Keychain dialog can keep it waiting.
    var read: @Sendable () -> STTKeyRead
    /// Saves the key in place of the saved one; nil deletes it. Returns what went wrong. Runs off
    /// the main thread too.
    var save: @Sendable (String?) -> BridgeError?

    static let keychain = STTKeyStore(read: { readSTTAPIKey() }, save: { saveSTTAPIKey($0) })
}

/// A build without a bundle id (`swift build`) keeps its own item: a development run must never
/// read or change the real app's key.
private let keychainService = Bundle.main.bundleIdentifier ?? "io.github.tinggeorge.invic.dev"
private let sttKeyAccount = "stt-api-key"

private var sttKeyItem: [String: Any] {
    [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: keychainService,
        kSecAttrAccount as String: sttKeyAccount,
    ]
}

private func readSTTAPIKey() -> STTKeyRead {
    var query = sttKeyItem
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var item: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &item)
    if status == errSecItemNotFound {
        return .notSet
    }

    guard status == errSecSuccess, let data = item as? Data else {
        NSLog("Invic: could not read the speech-to-text key from the Keychain: %@", keychainMessage(status))
        return .unreadable
    }
    return .set(String(decoding: data, as: UTF8.self))
}

/// Updated in place rather than deleted and added again, so a failed write never loses the key
/// that was there.
private func saveSTTAPIKey(_ key: String?) -> BridgeError? {
    guard let key else {
        let status = SecItemDelete(sttKeyItem as CFDictionary)
        if status == errSecSuccess || status == errSecItemNotFound {
            return nil
        }

        if userRefused(status) {
            return BridgeError(
                "Invic was not allowed to delete the old key from the Keychain, so it stays, and so does the old "
                    + "base URL.")
        }
        return BridgeError(
            "The Keychain would not delete the old key (\(keychainMessage(status))), so it stays, and so does the "
                + "old base URL.")
    }

    let value: [String: Any] = [kSecValueData as String: Data(key.utf8)]
    let updated = SecItemUpdate(sttKeyItem as CFDictionary, value as CFDictionary)
    if updated == errSecSuccess {
        return nil
    }

    guard updated == errSecItemNotFound else {
        return keyNotSaved(updated)
    }

    var newItem = sttKeyItem
    newItem[kSecValueData as String] = Data(key.utf8)
    // What Keychain Access shows for it
    newItem[kSecAttrLabel as String] = "Invic speech-to-text API key"
    let added = SecItemAdd(newItem as CFDictionary, nil)
    guard added == errSecSuccess else {
        return keyNotSaved(added)
    }
    return nil
}

private func keyNotSaved(_ status: OSStatus) -> BridgeError {
    if userRefused(status) {
        return BridgeError(
            "Invic was not allowed to change the key in the Keychain, so the saved one stays as it was. To "
                + "change it, type the key again and choose Allow.")
    }
    return BridgeError(
        "The Keychain would not save the new key (\(keychainMessage(status))); the saved one stays as it was. Type "
            + "the key again to try once more.")
}

/// Deny (or closing the dialog) when the Keychain asked whether Invic may use its item: the user's
/// own choice, nothing broke. Deny on that question is reported as errSecAuthFailed.
// ponytail: errSecAuthFailed also means a wrong Keychain password typed in that dialog; both read
// as "not allowed", which is true either way
private func userRefused(_ status: OSStatus) -> Bool {
    status == errSecUserCanceled || status == errSecAuthFailed
}

/// The Keychain's own words for `status` ("The specified item could not be found in the
/// keychain"), without the full stop: it goes in parentheses mid-sentence.
private func keychainMessage(_ status: OSStatus) -> String {
    guard let message = SecCopyErrorMessageString(status, nil) as String? else { return "error \(status)" }

    return message.hasSuffix(".") ? String(message.dropLast()) : message
}
#endif
