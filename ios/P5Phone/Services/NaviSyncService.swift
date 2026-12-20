import Foundation
import Security

@MainActor
final class NaviSyncService {
    private struct SyncError: LocalizedError {
        let errorDescription: String?
        init(_ message: String) { errorDescription = message }
    }

    // Never follow HTTP redirects when carrying pairing keys or device Bearer tokens.
    private final class NoRedirectDelegate: NSObject, URLSessionTaskDelegate {
        func urlSession(
            _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
            newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
        ) {
            completionHandler(nil)
        }
    }

    private let defaults = UserDefaults.standard
    private let serverUrlKey = "p5_phone_sync_server_url_v1"
    private let lastSyncAtKey = "p5_phone_sync_last_at_v1"
    private let noRedirect = NoRedirectDelegate()

    private let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 20
        config.timeoutIntervalForResource = 25
        return URLSession(configuration: config)
    }()

    private func keychainQuery() -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "com.p5phone.sync",
            kSecAttrAccount as String: "device_token"
        ]
    }

    private func readDeviceToken() -> String? {
        var query = keychainQuery()
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        guard status == errSecSuccess, let data = item as? Data,
              let token = String(data: data, encoding: .utf8), !token.isEmpty else {
            return nil
        }
        return token
    }

    private func writeDeviceToken(_ token: String) throws {
        let data = Data(token.utf8)
        let query = keychainQuery()
        let updateAttrs: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        ]
        let updateStatus = SecItemUpdate(query as CFDictionary, updateAttrs as CFDictionary)
        if updateStatus == errSecSuccess {
            return
        }
        if updateStatus == errSecItemNotFound {
            var addAttrs = query
            addAttrs[kSecValueData as String] = data
            addAttrs[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            let addStatus = SecItemAdd(addAttrs as CFDictionary, nil)
            guard addStatus == errSecSuccess else {
                throw SyncError("无法将同步凭据写入钥匙串（\(addStatus)）。")
            }
            return
        }
        throw SyncError("无法更新钥匙串中的同步凭据（\(updateStatus)）。")
    }

    private func deleteDeviceToken() {
        SecItemDelete(keychainQuery() as CFDictionary)
    }

    private func normalizeServerBaseUrl(_ raw: String) throws -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard !trimmed.isEmpty,
              let comps = URLComponents(string: trimmed),
              let scheme = comps.scheme?.lowercased(),
              let host = comps.host?.lowercased(), !host.isEmpty,
              comps.user == nil, comps.password == nil else {
            throw SyncError("请输入有效的服务器地址（如 https://navi.example.org）。")
        }
        if scheme == "https" {
            return trimmed
        }
        let isLocalHost = host == "127.0.0.1" || host == "localhost" || host.hasPrefix("192.168.") || host.hasPrefix("10.")
        if scheme == "http" && isLocalHost {
            return trimmed
        }
        throw SyncError("远程服务器必须使用 https:// 地址。")
    }

    var isConfigured: Bool {
        guard let url = defaults.string(forKey: serverUrlKey), !url.isEmpty else { return false }
        return readDeviceToken() != nil
    }

    func publicConfigPayload() -> [String: Any] {
        let url = defaults.string(forKey: serverUrlKey) ?? ""
        let hasToken = readDeviceToken() != nil
        let lastSyncAt = defaults.double(forKey: lastSyncAtKey)
        return [
            "configured": !url.isEmpty && hasToken,
            "serverUrl": url,
            "hasToken": hasToken,
            "lastSyncAt": lastSyncAt > 0 ? Int(lastSyncAt * 1000) : 0
        ]
    }

    func clearPairing() {
        let baseUrl = defaults.string(forKey: serverUrlKey) ?? ""
        let token = readDeviceToken()
        deleteDeviceToken()
        defaults.removeObject(forKey: serverUrlKey)
        defaults.removeObject(forKey: lastSyncAtKey)
        if !baseUrl.isEmpty, let token, let endpoint = URL(string: "\(baseUrl)/api/unpair") {
            var req = URLRequest(url: endpoint)
            req.httpMethod = "POST"
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            let currentSession = session
            let delegate = noRedirect
            Task.detached {
                _ = try? await currentSession.data(for: req, delegate: delegate)
            }
        }
    }

    func pair(serverUrl rawUrl: String, phoneKey rawKey: String) async throws -> [String: Any] {
        let baseUrl = try normalizeServerBaseUrl(rawUrl)
        let phoneKey = rawKey.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !phoneKey.isEmpty else {
            throw SyncError("请输入手机配对码。")
        }
        guard let endpoint = URL(string: "\(baseUrl)/api/pair") else {
            throw SyncError("服务器地址格式无效。")
        }

        var request = URLRequest(url: endpoint)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: [
            "phoneKey": phoneKey,
            "deviceName": "iPhone"
        ])

        let (data, response) = try await session.data(for: request, delegate: noRedirect)
        guard let http = response as? HTTPURLResponse else {
            throw SyncError("服务器响应无效。")
        }
        let json = (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
        guard (200..<300).contains(http.statusCode),
              let deviceToken = json["deviceToken"] as? String, !deviceToken.isEmpty else {
            let msg = (json["error"] as? String) ?? "配对失败（HTTP \(http.statusCode)）"
            throw SyncError(msg)
        }

        try writeDeviceToken(deviceToken)
        defaults.set(baseUrl, forKey: serverUrlKey)
        defaults.set(Date().timeIntervalSince1970, forKey: lastSyncAtKey)
        return publicConfigPayload()
    }

    func sync(payload: [String: Any]) async throws -> [String: Any] {
        guard let baseUrl = defaults.string(forKey: serverUrlKey), !baseUrl.isEmpty,
              let token = readDeviceToken() else {
            throw SyncError("尚未配对云同步服务器。")
        }
        guard let endpoint = URL(string: "\(baseUrl)/api/sync") else {
            throw SyncError("云同步服务器地址无效。")
        }

        var request = URLRequest(url: endpoint)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.httpBody = try JSONSerialization.data(withJSONObject: payload)

        let (data, response) = try await session.data(for: request, delegate: noRedirect)
        guard let http = response as? HTTPURLResponse else {
            throw SyncError("同步响应无效。")
        }
        let json = (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
        if http.statusCode == 401 {
            throw SyncError("设备配对已失效，请在设置里重新配对。")
        }
        guard (200..<300).contains(http.statusCode) else {
            let msg = (json["error"] as? String) ?? "同步失败（HTTP \(http.statusCode)）"
            throw SyncError(msg)
        }
        defaults.set(Date().timeIntervalSince1970, forKey: lastSyncAtKey)
        return json
    }
}
