import Foundation
import Security
import Darwin

// The token JSON travels only through an anonymous process pipe to this
// helper. Keychain encrypts it locally. Never accept secrets in argv.
let query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: "local.wolt-mcp.shopping",
    kSecAttrAccount as String: "session"
]
func fail(_ status: OSStatus) -> Never {
    FileHandle.standardError.write(Data("Keychain operation failed (\(status))\n".utf8))
    exit(1)
}
guard CommandLine.arguments.count == 2 else { exit(2) }
switch CommandLine.arguments[1] {
case "read":
    guard isatty(STDOUT_FILENO) == 0 else { exit(2) }
    var q = query
    q[kSecReturnData as String] = true
    q[kSecMatchLimit as String] = kSecMatchLimitOne
    var item: CFTypeRef?
    let s = SecItemCopyMatching(q as CFDictionary, &item)
    if s == errSecItemNotFound {
        FileHandle.standardOutput.write(Data("{}".utf8))
    } else if s == errSecSuccess, let d = item as? Data {
        FileHandle.standardOutput.write(d)
    } else { fail(s) }
case "write":
    let data = FileHandle.standardInput.readDataToEndOfFile()
    guard data.count <= 65536,
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          Set(obj.keys).isSubset(of: ["accessToken","refreshToken","rotatedRefreshToken"]) else { exit(2) }
    let changes = [kSecValueData as String: data]
    let s = SecItemUpdate(query as CFDictionary, changes as CFDictionary)
    if s == errSecItemNotFound {
        var add = query; add[kSecValueData as String] = data
        let result = SecItemAdd(add as CFDictionary, nil)
        if result != errSecSuccess { fail(result) }
    } else if s != errSecSuccess { fail(s) }
case "delete":
    let s = SecItemDelete(query as CFDictionary)
    if s != errSecSuccess && s != errSecItemNotFound { fail(s) }
default: exit(2)
}
