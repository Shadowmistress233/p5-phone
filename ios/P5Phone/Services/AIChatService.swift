import Foundation
import Security

@MainActor
final class AIChatService {
    private enum Provider: String {
        case openai, gemini

        var baseUrl: String {
            switch self {
            case .openai: return "https://api.openai.com/v1"
            case .gemini: return "https://generativelanguage.googleapis.com/v1beta"
            }
        }

        var model: String {
            switch self {
            case .openai: return "claude-sonnet-5-5"
            case .gemini: return "gemini-2.5-flash"
            }
        }
    }

    private struct Config {
        let provider: Provider
        let baseUrl: String
        let model: String

        var fields: [String: String] {
            ["provider": provider.rawValue, "baseUrl": baseUrl, "model": model]
        }
    }

    private struct ServiceError: LocalizedError {
        let errorDescription: String?

        init(_ message: String) { errorDescription = message }
    }

    // Prevent a relay redirect from forwarding credentials to another origin.
    private final class RedirectGuard: NSObject, URLSessionTaskDelegate {
        func urlSession(
            _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
            newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
        ) {
            guard let from = response.url, let to = request.url,
                  from.scheme == to.scheme, from.host == to.host, from.port == to.port,
                  request.httpMethod == "POST" else {
                completionHandler(nil)
                return
            }
            completionHandler(request)
        }
    }

    private let defaults = UserDefaults.standard
    private let configKey = "p5_phone_ai_config_v1"
    private let keychainQuery: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "com.p5phone.ai",
        kSecAttrAccount as String: "api_key"
    ]
    private let redirectGuard = RedirectGuard()
    private let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 45
        configuration.timeoutIntervalForResource = 45
        return URLSession(configuration: configuration)
    }()

    private var config: Config {
        let fields = defaults.dictionary(forKey: configKey) ?? [:]
        let provider = (fields["provider"] as? String).flatMap(Provider.init(rawValue:)) ?? .openai
        return Config(
            provider: provider,
            baseUrl: nonEmpty(fields["baseUrl"]) ?? provider.baseUrl,
            model: nonEmpty(fields["model"]) ?? provider.model
        )
    }

    func publicConfigPayload() -> [String: Any] {
        let key = (try? readApiKey()) ?? ""
        var fields: [String: Any] = config.fields
        if !key.isEmpty {
            fields["baseUrl"] = redact(config.baseUrl, key: key)
            fields["model"] = redact(config.model, key: key)
        }
        fields["hasApiKey"] = !key.isEmpty
        fields["apiKeyMasked"] = key.isEmpty ? "" : "••••" + (key.count >= 6 ? String(key.suffix(4)) : "")
        return fields
    }

    func saveConfig(_ payload: [String: Any]) throws {
        guard let rawProvider = payload["provider"] as? String,
              let provider = Provider(rawValue: rawProvider) else {
            throw ServiceError("请选择有效的 AI 服务商。")
        }

        let baseUrl = nonEmpty(payload["baseUrl"]) ?? provider.baseUrl
        let url = try urlComponents(baseUrl, provider: provider)
        let next = Config(
            provider: provider, baseUrl: url.string ?? baseUrl, model: nonEmpty(payload["model"]) ?? provider.model
        )

        if payload["clearApiKey"] as? Bool == true {
            let status = SecItemDelete(keychainQuery as CFDictionary)
            guard status == errSecSuccess || status == errSecItemNotFound else {
                throw ServiceError("无法清除钥匙串中的 API 密钥。")
            }
        } else if let key = nonEmpty(payload["apiKey"]) {
            try writeApiKey(key)
        }
        defaults.set(next.fields, forKey: configKey)
    }

    func testConnection() async -> (ok: Bool, latencyMs: Int, model: String, error: String?) {
        let config = self.config
        let start = DispatchTime.now().uptimeNanoseconds
        let messages = [["role": "user", "content": "Reply with OK"]]
        var model = config.model
        var failure: String?
        do {
            let key = try requiredApiKey()
            model = redact(model, key: key)
            _ = try await completion(config, key: key, systemPrompt: "Reply with OK.", messages: messages, test: true)
        } catch {
            failure = error.localizedDescription
        }
        let latency = Int((DispatchTime.now().uptimeNanoseconds - start) / 1_000_000)
        return (failure == nil, latency, model, failure)
    }

    func chat(systemPrompt: String, messages: [[String: String]]) async throws
        -> (reply: String, proposals: [[String: Any]]) {
        let config = self.config
        let key = try requiredApiKey()
        let text = try await completion(config, key: key, systemPrompt: systemPrompt, messages: messages, test: false)
        return parseChat(text, key: key)
    }

    private func readApiKey() throws -> String? {
        var query = keychainQuery
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = result as? Data,
              let key = String(data: data, encoding: .utf8) else {
            throw ServiceError("无法读取钥匙串中的 API 密钥。")
        }
        return key
    }

    private func requiredApiKey() throws -> String {
        guard let key = try readApiKey(), !key.isEmpty else {
            throw ServiceError("请先在 AI 设置中填写 API 密钥。")
        }
        return key
    }

    private func writeApiKey(_ key: String) throws {
        let attributes: [String: Any] = [
            kSecValueData as String: Data(key.utf8),
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        ]
        var status = SecItemAdd(keychainQuery.merging(attributes) { _, new in new } as CFDictionary, nil)
        if status == errSecDuplicateItem {
            status = SecItemUpdate(keychainQuery as CFDictionary, attributes as CFDictionary)
        }
        guard status == errSecSuccess else {
            throw ServiceError("无法将 API 密钥保存到钥匙串。")
        }
    }

    private func urlComponents(_ baseUrl: String, provider: Provider) throws -> URLComponents {
        guard var components = URLComponents(string: baseUrl),
              let scheme = components.scheme?.lowercased(), scheme == "https" || scheme == "http",
              let host = components.host, !host.isEmpty, components.url != nil,
              components.user == nil, components.password == nil else {
            throw ServiceError("API 地址无效，请填写完整的 HTTPS 或 HTTP 地址。")
        }
        components.fragment = nil
        if provider == .gemini, let items = components.queryItems,
           items.contains(where: { $0.name.lowercased() == "key" }) {
            let remaining = items.filter { $0.name.lowercased() != "key" }
            components.queryItems = remaining.isEmpty ? nil : remaining
        }
        return components
    }

    private func endpoint(_ config: Config) throws -> URL {
        var components = try urlComponents(config.baseUrl, provider: config.provider)
        var path = components.percentEncodedPath
        while path.hasSuffix("/") { path.removeLast() }
        switch config.provider {
        case .openai:
            if !path.hasSuffix("/chat/completions") {
                if !path.hasSuffix("/v1") && !path.hasSuffix("/v1beta/openai") { path += "/v1" }
                path += "/chat/completions"
            }
        case .gemini:
            if !path.hasSuffix(":generateContent") {
                let model = config.model.hasPrefix("models/") ? String(config.model.dropFirst(7)) : config.model
                let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~"))
                guard !model.isEmpty, let encoded = model.addingPercentEncoding(withAllowedCharacters: allowed) else {
                    throw ServiceError("Gemini 模型名称无效。")
                }
                path += "/models/\(encoded):generateContent"
            }
        }
        components.percentEncodedPath = path
        guard let url = components.url else { throw ServiceError("API 地址无效。") }
        return url
    }

    private func completion(
        _ config: Config, key: String, systemPrompt: String, messages: [[String: String]], test: Bool
    ) async throws -> String {
        var request = URLRequest(url: try endpoint(config), timeoutInterval: 45)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")

        var body: [String: Any]
        switch config.provider {
        case .openai:
            request.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
            body = [
                "model": config.model, "temperature": 0.4,
                "messages": [["role": "system", "content": systemPrompt]] + messages
            ]
            if test { body["max_tokens"] = 8 }
        case .gemini:
            request.setValue(key, forHTTPHeaderField: "x-goog-api-key")
            var generation: [String: Any] = ["temperature": 0.4]
            if test {
                generation["maxOutputTokens"] = 8
            } else {
                generation["responseMimeType"] = "application/json"
            }
            body = [
                "systemInstruction": ["parts": [["text": systemPrompt]]],
                "contents": messages.map { message -> [String: Any] in
                    ["role": message["role"] == "assistant" ? "model" : "user",
                     "parts": [["text": message["content"] ?? ""]]]
                },
                "generationConfig": generation
            ]
        }
        request.httpBody = try JSONSerialization.data(withJSONObject: body)

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request, delegate: redirectGuard)
        } catch let error as URLError {
            switch error.code {
            case .timedOut: throw ServiceError("AI 请求超时，请稍后重试。")
            case .notConnectedToInternet, .networkConnectionLost:
                throw ServiceError("网络连接已断开，请检查网络后重试。")
            case .badURL, .unsupportedURL: throw ServiceError("API 地址无效。")
            case .appTransportSecurityRequiresSecureConnection:
                throw ServiceError("iOS 阻止了不安全的 HTTP 连接，请使用 HTTPS 地址。")
            default: throw ServiceError("无法连接 AI 服务，请检查网络和 API 地址。")
            }
        } catch {
            throw ServiceError("无法连接 AI 服务，请检查网络和 API 地址。")
        }

        guard let http = response as? HTTPURLResponse else {
            throw ServiceError("AI 服务返回了无效响应。")
        }
        let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        guard (200..<300).contains(http.statusCode) else {
            throw httpError(http.statusCode, json: json, key: key)
        }

        let text: String?
        switch config.provider {
        case .openai:
            let choices = json?["choices"] as? [[String: Any]]
            let message = choices?.first?["message"] as? [String: Any]
            text = (message?["content"] as? String) ?? joinedText(message?["content"])
        case .gemini:
            let candidates = json?["candidates"] as? [[String: Any]]
            let content = candidates?.first?["content"] as? [String: Any]
            let parts = content?["parts"] as? [[String: Any]]
            text = joinedText(parts?.filter { $0["thought"] as? Bool != true })
        }
        if let text = nonEmpty(text) { return text }
        if test, config.provider == .gemini,
           let candidates = json?["candidates"] as? [[String: Any]],
           candidates.first?["finishReason"] as? String == "MAX_TOKENS" {
            // A thinking model can spend the entire ping budget before emitting text.
            return ""
        }
        throw ServiceError("AI 服务未返回可用的回复，请检查模型设置或重试。")
    }

    private func joinedText(_ value: Any?) -> String? {
        (value as? [[String: Any]])?.compactMap { $0["text"] as? String }.joined()
    }

    private func httpError(_ status: Int, json: [String: Any]?, key: String) -> ServiceError {
        let message: String
        switch status {
        case 401: message = "API 密钥无效或已过期（401）。"
        case 403: message = "API 密钥没有访问此模型的权限（403）。"
        case 404: message = "找不到 API 接口或模型（404），请检查设置。"
        case 429: message = "请求过于频繁或额度不足（429），请稍后重试或检查额度。"
        case 500...599: message = "AI 服务暂时不可用（\(status)），请稍后重试。"
        default: message = "AI 请求失败（HTTP \(status)）。"
        }
        let error = json?["error"] as? [String: Any]
        guard let detail = nonEmpty(error?["message"]) else { return ServiceError(message) }
        return ServiceError(message + " " + String(redact(detail, key: key).prefix(200)))
    }

    private func parseChat(_ text: String, key: String) -> (reply: String, proposals: [[String: Any]]) {
        if let object = chatObject(text), let reply = object["reply"] as? String {
            let proposals = (object["proposals"] as? [Any] ?? []).compactMap { value in
                (value as? [String: Any]).flatMap { normalizeProposal($0, key: key) }
            }
            return (redact(reply, key: key), proposals)
        }
        return (redact(text, key: key), [])
    }

    private func chatObject(_ text: String) -> [String: Any]? {
        if let object = decodeChatObject(text[...]) { return object }
        let fence = #"```(?:json)?\s*(\{[\s\S]*?\})\s*```"#
        if let regex = try? NSRegularExpression(pattern: fence, options: .caseInsensitive) {
            for match in regex.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
                if let range = Range(match.range(at: 1), in: text), let object = decodeChatObject(text[range]) {
                    return object
                }
            }
        }
        // Scan candidate objects in order, respecting braces and escapes inside JSON strings.
        var start = text.startIndex
        while let opening = text[start...].firstIndex(of: "{") {
            var depth = 0
            var inString = false
            var escaped = false
            for index in text.indices[opening...] {
                let character = text[index]
                if inString {
                    if escaped {
                        escaped = false
                    } else if character == "\\" {
                        escaped = true
                    } else if character == "\"" {
                        inString = false
                    }
                } else if character == "\"" {
                    inString = true
                } else if character == "{" {
                    depth += 1
                } else if character == "}" {
                    depth -= 1
                    if depth == 0 {
                        if let object = decodeChatObject(text[opening...index]) { return object }
                        break
                    }
                }
            }
            start = text.index(after: opening)
        }
        return nil
    }

    private func decodeChatObject(_ text: Substring) -> [String: Any]? {
        guard let object = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any],
              object["reply"] is String else { return nil }
        return object
    }

    private func normalizeProposal(_ proposal: [String: Any], key: String) -> [String: Any]? {
        guard let id = nonEmpty(proposal["id"]), let type = nonEmpty(proposal["type"]),
              ["addSlotTask", "openMap", "openQuest"].contains(type),
              let title = nonEmpty(proposal["title"]) else { return nil }
        var fields: [String: Any] = [
            "id": redact(id, key: key), "type": type, "title": redact(title, key: key)
        ]
        for field in ["slotId", "locationId", "locationName", "stat", "questId", "reason"] {
            if let text = nonEmpty(proposal[field]) { fields[field] = redact(text, key: key) }
        }
        if let points = proposal["points"] as? NSNumber, String(cString: points.objCType) != "c",
           points.doubleValue.isFinite {
            fields["points"] = points
        }
        return fields
    }

    private func nonEmpty(_ value: Any?) -> String? {
        guard let text = (value as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
              !text.isEmpty else { return nil }
        return text
    }

    private func redact(_ value: String, key: String) -> String {
        var result = value.replacingOccurrences(of: key, with: "••••")
        if let encoded = key.addingPercentEncoding(withAllowedCharacters: .alphanumerics), encoded != key {
            result = result.replacingOccurrences(of: encoded, with: "••••", options: .caseInsensitive)
        }
        return result
    }
}
