import CryptoKit
import Foundation
import Security

@MainActor
final class AIChatService {
    struct StreamChatResult {
        let rawReply: String
        let thinkingText: String
        let model: String
        let latencyMs: Int
        let threadId: String?
    }

    private enum Provider: String, Codable {
        case openai, gemini

        var baseUrl: String {
            switch self {
            case .openai: return "https://api.openai.com/v1"
            case .gemini: return "https://generativelanguage.googleapis.com/v1beta"
            }
        }
    }

    private struct Profile: Codable {
        let id: String
        let name: String
        let provider: Provider
        let baseUrl: String
        var model: String
        var cachedModels: [String]

        static let empty = Profile(
            id: "default", name: "默认接口", provider: .openai, baseUrl: "", model: "", cachedModels: []
        )
    }

    private struct ProfileStore: Codable {
        var activeProfileId = Profile.empty.id
        var profiles = [Profile.empty]
    }

    private struct BundledPreset: Decodable {
        let id: String?
        let name: String?
        let provider: Provider?
        let baseUrl: String
        let model: String?
        let cachedModels: [String]?
        let apiKey: String?
        let activate: Bool?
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
                  from.scheme?.lowercased() == to.scheme?.lowercased(),
                  from.host?.lowercased() == to.host?.lowercased(),
                  effectivePort(from) == effectivePort(to),
                  to.user == nil, to.password == nil,
                  request.httpMethod == "GET" || request.httpMethod == "POST" else {
                completionHandler(nil)
                return
            }
            completionHandler(request)
        }

        private func effectivePort(_ url: URL) -> Int {
            url.port ?? (url.scheme?.lowercased() == "https" ? 443 : 80)
        }
    }

    private let defaults = UserDefaults.standard
    private let profilesKey = "p5_phone_ai_profiles_v2"
    private let legacyConfigKey = "p5_phone_ai_config_v1"
    private let presetHashKey = "p5_phone_ai_preset_hash_v1"
    private var modelFetches: [String: UUID] = [:]

    private func keychainQuery(profileId: String?) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "com.p5phone.ai",
            kSecAttrAccount as String: profileId.map { "api_key_\($0)" } ?? "api_key"
        ]
    }

    private let redirectGuard = RedirectGuard()
    private let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 120
        configuration.timeoutIntervalForResource = 180
        return URLSession(configuration: configuration)
    }()

    private func loadProfiles() throws -> ProfileStore {
        if let saved = defaults.object(forKey: profilesKey) {
            if let data = saved as? Data,
               let store = try? JSONDecoder().decode(ProfileStore.self, from: data),
               store.profiles.contains(where: { $0.id == store.activeProfileId }) {
                return applyBundledPresetIfNeeded(to: store)
            }
            throw ServiceError("无法读取 AI 接口设置。")
        }

        var store = ProfileStore()
        if let legacy = defaults.dictionary(forKey: legacyConfigKey) {
            let provider = (legacy["provider"] as? String).flatMap(Provider.init(rawValue:)) ?? .openai
            let baseUrl = nonEmpty(legacy["baseUrl"]) ?? provider.baseUrl
            let components = try? urlComponents(baseUrl, provider: provider)
            store.profiles[0] = Profile(
                id: Profile.empty.id, name: components?.host ?? Profile.empty.name,
                provider: provider, baseUrl: components?.string ?? "", model: nonEmpty(legacy["model"]) ?? "",
                cachedModels: []
            )
        }
        let data = try JSONEncoder().encode(store)
        if let key = try readApiKey(profileId: nil), !key.isEmpty {
            try writeApiKey(key, profileId: Profile.empty.id)
        }
        defaults.set(data, forKey: profilesKey)
        return applyBundledPresetIfNeeded(to: store)
    }

    private func applyBundledPresetIfNeeded(to existing: ProfileStore) -> ProfileStore {
        guard let url = Bundle.main.url(forResource: "navi-preset.local", withExtension: "json"),
              let data = try? Data(contentsOf: url) else {
            return existing
        }
        let digest = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        if defaults.string(forKey: presetHashKey) == digest {
            return existing
        }
        guard let preset = try? JSONDecoder().decode(BundledPreset.self, from: data),
              let rawBaseUrl = nonEmpty(preset.baseUrl) else {
            return existing
        }
        let provider = preset.provider ?? .openai
        guard let parsedUrl = try? urlComponents(rawBaseUrl, provider: provider) else {
            return existing
        }

        let id = nonEmpty(preset.id) ?? "local-preset"
        let name = nonEmpty(preset.name) ?? (parsedUrl.host ?? "Navi")
        let model = nonEmpty(preset.model) ?? ""
        var cachedModels = uniqueModels(preset.cachedModels ?? [])
        if !model.isEmpty && !cachedModels.contains(model) {
            cachedModels.insert(model, at: 0)
        }
        let next = Profile(
            id: id,
            name: name,
            provider: provider,
            baseUrl: parsedUrl.string ?? rawBaseUrl,
            model: model,
            cachedModels: Array(cachedModels.prefix(300))
        )

        do {
            var store = existing
            let isOnlyBlankDefault: Bool
            if store.profiles.count == 1 &&
                store.profiles[0].id == Profile.empty.id &&
                store.profiles[0].baseUrl.isEmpty &&
                store.profiles[0].model.isEmpty {
                let existingKey = try readApiKey(profileId: Profile.empty.id) ?? ""
                isOnlyBlankDefault = existingKey.isEmpty
            } else {
                isOnlyBlankDefault = false
            }

            if isOnlyBlankDefault {
                store.profiles = [next]
            } else if let idx = store.profiles.firstIndex(where: { $0.id == id }) {
                let merged = uniqueModels(next.cachedModels + store.profiles[idx].cachedModels)
                store.profiles[idx] = Profile(
                    id: next.id,
                    name: next.name,
                    provider: next.provider,
                    baseUrl: next.baseUrl,
                    model: next.model.isEmpty ? store.profiles[idx].model : next.model,
                    cachedModels: Array(merged.prefix(300))
                )
            } else {
                store.profiles.append(next)
            }
            if preset.activate != false || isOnlyBlankDefault {
                store.activeProfileId = id
            }

            let encoded = try JSONEncoder().encode(store)
            if let key = nonEmpty(preset.apiKey) {
                try writeApiKey(key, profileId: id)
            }
            defaults.set(encoded, forKey: profilesKey)
            defaults.set(digest, forKey: presetHashKey)
            return store
        } catch {
            // Keep preset hash unset so locked-device Keychain failures retry cleanly on next launch.
            return existing
        }
    }

    private func profile(id: String?) throws -> Profile {
        let store = try loadProfiles()
        guard let profile = store.profiles.first(where: { $0.id == (id ?? store.activeProfileId) }) else {
            throw ServiceError("找不到指定的 AI 接口。")
        }
        return profile
    }

    func publicConfigPayload() -> [String: Any] {
        let store = (try? loadProfiles()) ?? ProfileStore()
        return [
            "activeProfileId": store.activeProfileId,
            "profiles": store.profiles.map { profile -> [String: Any] in
                let key = (try? readApiKey(profileId: profile.id)) ?? ""
                return [
                    "id": profile.id, "provider": profile.provider.rawValue,
                    "name": redact(profile.name, key: key), "baseUrl": redact(profile.baseUrl, key: key),
                    "model": redact(profile.model, key: key),
                    "cachedModels": profile.cachedModels.map { redact($0, key: key) },
                    "hasApiKey": !key.isEmpty,
                    "apiKeyMasked": key.isEmpty ? "" : "••••" + (key.count >= 6 ? String(key.suffix(4)) : "")
                ]
            }
        ]
    }

    func saveConfig(_ payload: [String: Any]) throws -> String {
        guard let rawProvider = payload["provider"] as? String,
              let provider = Provider(rawValue: rawProvider) else {
            throw ServiceError("请选择有效的 AI 服务商。")
        }

        var store = try loadProfiles()
        let requestedId = nonEmpty(payload["id"])
        let index = store.profiles.firstIndex { $0.id == requestedId }
        let existing = index.map { store.profiles[$0] }
        let id = existing?.id ?? UUID().uuidString
        let baseUrl = (payload["baseUrl"] as? String ?? existing?.baseUrl ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let url = try urlComponents(baseUrl.isEmpty ? provider.baseUrl : baseUrl, provider: provider)
        let fallbackName = url.host ?? "接口 \(store.profiles.count + 1)"
        let name = nonEmpty(payload["name"] ?? existing?.name) ?? fallbackName
        let model = (payload["model"] as? String ?? existing?.model ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let cachedModels = (payload["cachedModels"] as? [String]).map { Array(uniqueModels($0).prefix(300)) }
        let next = Profile(
            id: id, name: name, provider: provider, baseUrl: url.string ?? baseUrl, model: model,
            cachedModels: cachedModels ?? existing?.cachedModels ?? []
        )

        if let index {
            store.profiles[index] = next
        } else {
            store.profiles.append(next)
        }
        if payload["activate"] as? Bool != false { store.activeProfileId = id }
        let data = try JSONEncoder().encode(store)
        if payload["clearApiKey"] as? Bool == true {
            try deleteApiKey(profileId: id)
        } else if let key = nonEmpty(payload["apiKey"]) {
            try writeApiKey(key, profileId: id)
        }
        modelFetches[id] = nil
        defaults.set(data, forKey: profilesKey)
        return id
    }

    func selectProfile(id: String) {
        guard var store = try? loadProfiles(), store.profiles.contains(where: { $0.id == id }) else { return }
        store.activeProfileId = id
        if let data = try? JSONEncoder().encode(store) { defaults.set(data, forKey: profilesKey) }
    }

    func deleteProfile(id: String) throws {
        var store = try loadProfiles()
        guard let index = store.profiles.firstIndex(where: { $0.id == id }) else {
            throw ServiceError("找不到指定的 AI 接口。")
        }
        store.profiles.remove(at: index)
        if store.profiles.isEmpty { store.profiles = [Profile.empty] }
        if store.activeProfileId == id { store.activeProfileId = store.profiles[0].id }
        let data = try JSONEncoder().encode(store)
        try deleteApiKey(profileId: id)
        modelFetches[id] = nil
        defaults.set(data, forKey: profilesKey)
    }

    func fetchModels(profileId: String? = nil) async -> (ok: Bool, profileId: String, models: [String], error: String?) {
        var id = profileId ?? Profile.empty.id
        var key = ""
        do {
            let profile = try profile(id: profileId)
            id = profile.id
            key = try requiredApiKey(profileId: id)
            var request = URLRequest(url: try endpoint(profile, models: true), timeoutInterval: 45)
            request.httpMethod = "GET"
            authorize(&request, provider: profile.provider, key: key)

            let token = UUID()
            modelFetches[id] = token
            defer {
                if modelFetches[id] == token { modelFetches[id] = nil }
            }
            let json = try await responseObject(for: request, key: key)
            let models = try modelIds(json, provider: profile.provider)
                .filter { redact($0, key: key) == $0 }

            var store = try loadProfiles()
            guard modelFetches[id] == token,
                  let index = store.profiles.firstIndex(where: { $0.id == id }) else {
                throw ServiceError("AI 接口设置已更新，请重新获取模型。")
            }
            store.profiles[index].cachedModels = models
            if store.profiles[index].model.isEmpty, let first = models.first {
                store.profiles[index].model = first
            }
            defaults.set(try JSONEncoder().encode(store), forKey: profilesKey)
            return (true, id, models, nil)
        } catch {
            return (false, id, [], redact(error.localizedDescription, key: key))
        }
    }

    private func modelIds(_ json: [String: Any]?, provider: Provider) throws -> [String] {
        switch provider {
        case .openai:
            if let data = json?["data"] as? [[String: Any]] {
                return uniqueModels(data.compactMap { $0["id"] as? String }).sorted()
            }
        case .gemini:
            if let models = json?["models"] as? [[String: Any]] {
                let names = models.compactMap { model -> String? in
                    if let methods = model["supportedGenerationMethods"],
                       (methods as? [String])?.contains("generateContent") != true { return nil }
                    return nonEmpty(model["name"]).map(geminiModelId)
                }
                return uniqueModels(names).sorted()
            }
        }
        throw ServiceError("AI 服务返回的模型列表格式无效。")
    }

    func testConnection(profileId: String? = nil) async -> (ok: Bool, latencyMs: Int, model: String, error: String?) {
        let start = DispatchTime.now().uptimeNanoseconds
        let messages = [["role": "user", "content": "Reply with OK"]]
        var model = ""
        var key = ""
        var failure: String?
        do {
            let profile = try profile(id: profileId)
            try requireModel(profile)
            key = try requiredApiKey(profileId: profile.id)
            model = redact(profile.model, key: key)
            _ = try await completion(
                profile, key: key, systemPrompt: "Reply with OK.", messages: messages,
                test: true, sessionId: "p5-conn-test"
            )
        } catch {
            failure = redact(error.localizedDescription, key: key)
        }
        let latency = Int((DispatchTime.now().uptimeNanoseconds - start) / 1_000_000)
        return (failure == nil, latency, model, failure)
    }

    func chat(systemPrompt: String, messages: [[String: String]], sessionId: String? = nil) async throws
        -> (reply: String, proposals: [[String: Any]]) {
        let profile = try profile(id: nil)
        try requireModel(profile)
        let key = try requiredApiKey(profileId: profile.id)
        do {
            let text = try await completion(
                profile, key: key, systemPrompt: systemPrompt, messages: messages, test: false, sessionId: sessionId
            )
            return parseChat(text, key: key)
        } catch {
            throw ServiceError(redact(error.localizedDescription, key: key))
        }
    }

    func bridgeJsonRequest(method: String, path: String, body: [String: Any]?) async throws -> (status: Int, data: Any) {
        let upper = method.uppercased()
        guard ["GET", "POST", "PATCH", "DELETE"].contains(upper) else {
            throw ServiceError("不支持的桥接请求方法。")
        }
        guard path.hasPrefix("/t3/"),
              path.unicodeScalars.allSatisfy({ $0.value >= 0x21 && $0.value <= 0x7E }),
              !path.contains(".."),
              !path.contains("//"),
              !path.contains("@"),
              !path.contains("://"),
              !path.contains("#"),
              !path.contains("\\") else {
            throw ServiceError("无效的桥接请求路径。")
        }
        func isValidPercentEncoded(_ value: String, allowQuery: Bool) -> Bool {
            let allowedChars = allowQuery
                ? CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~:@!$&'()*+,;=/?")
                : CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~:@!$&'()*+,;=/")
            let hex = CharacterSet(charactersIn: "0123456789abcdefABCDEF")
            let scalars = Array(value.unicodeScalars)
            var i = 0
            while i < scalars.count {
                let s = scalars[i]
                if s == "%" {
                    guard i + 2 < scalars.count,
                          hex.contains(scalars[i + 1]),
                          hex.contains(scalars[i + 2]) else {
                        return false
                    }
                    i += 3
                } else if allowedChars.contains(s) {
                    i += 1
                } else {
                    return false
                }
            }
            return true
        }
        let profile = try profile(id: nil)
        guard profile.provider == .openai else {
            throw ServiceError("当前接口不支持 T3 通讯录。")
        }
        let key = try requiredApiKey(profileId: profile.id)
        let modelsUrl = try endpoint(profile, models: true)
        guard var components = URLComponents(url: modelsUrl, resolvingAgainstBaseURL: false) else {
            throw ServiceError("API 地址无效。")
        }
        var basePath = components.percentEncodedPath
        if basePath.hasSuffix("/models") {
            basePath.removeLast("/models".count)
        }
        let splitIdx = path.firstIndex(of: "?")
        let relPath = splitIdx.map { String(path[..<$0]) } ?? path
        let rawQuery = splitIdx.map { String(path[path.index(after: $0)...]) }
        guard isValidPercentEncoded(relPath, allowQuery: false),
              rawQuery.map({ isValidPercentEncoded($0, allowQuery: true) }) ?? true else {
            throw ServiceError("无效的桥接请求路径。")
        }
        components.percentEncodedPath = basePath + relPath
        components.percentEncodedQuery = rawQuery
        guard let url = components.url else {
            throw ServiceError("API 地址无效。")
        }

        var request = URLRequest(url: url, timeoutInterval: 25)
        request.httpMethod = upper
        authorize(&request, provider: .openai, key: key)
        if let body, upper != "GET" && upper != "DELETE" {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }

        do {
            let (data, response) = try await session.data(for: request, delegate: redirectGuard)
            guard let http = response as? HTTPURLResponse else {
                throw ServiceError("桥接服务返回了无效响应。")
            }
            let obj = (try? JSONSerialization.jsonObject(with: data)) ?? [:]
            return (http.statusCode, obj)
        } catch let error as URLError {
            throw connectionError(error)
        } catch let error as ServiceError {
            throw error
        } catch {
            throw ServiceError(redact(error.localizedDescription, key: key))
        }
    }

    func chatStream(
        systemPrompt: String,
        messages: [[String: String]],
        sessionId: String? = nil,
        contactId: String? = nil,
        threadId: String? = nil,
        newThread: Bool = false,
        ephemeral: Bool = false,
        modelOverride: String? = nil,
        onDelta: @escaping @Sendable (_ contentDelta: String, _ thinkingDelta: String) -> Void
    ) async throws -> StreamChatResult {
        let start = DispatchTime.now().uptimeNanoseconds
        let profile = try profile(id: nil)
        if nonEmpty(modelOverride) == nil { try requireModel(profile) }
        let key = try requiredApiKey(profileId: profile.id)
        let request = try completionRequest(
            profile, key: key, systemPrompt: systemPrompt, messages: messages,
            test: false, stream: true, sessionId: sessionId,
            contactId: contactId, threadId: threadId, newThread: newThread,
            ephemeral: ephemeral, modelOverride: modelOverride
        )

        var reply = ""
        var thinking = ""
        var model = nonEmpty(modelOverride) ?? profile.model
        var resolvedThreadId = sanitizedSessionId(threadId)
        var pendingContent = ""
        var pendingThinking = ""
        let encodedKeys = [CharacterSet.alphanumerics,
                           CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~"))]
            .compactMap { key.addingPercentEncoding(withAllowedCharacters: $0) }
            .filter { $0 != key }

        let keyLength = encodedKeys.reduce(key.count) { max($0, $1.count) }

        func emit(_ content: String, _ thought: String) {
            reply += content
            thinking += thought
            if !content.isEmpty || !thought.isEmpty { onDelta(content, thought) }
        }

        // Hold a trailing partial credential until the next chunk can confirm it.
        func safeDelta(_ delta: String, pending: inout String) -> String {
            let text = redact(pending + delta, key: key)
            pending = ""
            let limit = min(text.count, keyLength - 1)
            if limit > 0 {
                for length in (1...limit).reversed() {
                    let suffix = String(text.suffix(length))
                    if key.hasPrefix(suffix) || encodedKeys.contains(where: {
                        $0.lowercased().hasPrefix(suffix.lowercased())
                    }) {
                        pending = suffix
                        return String(text.dropLast(length))
                    }
                }
            }
            return text
        }

        func consume(_ object: [String: Any], streaming: Bool) throws {
            if object["error"] is [String: Any] {
                throw httpError(200, json: object, key: key)
            }
            if let tid = nonEmpty(object["t3_thread_id"]) {
                resolvedThreadId = redact(tid, key: key)
            }
            let chunk = streamChunk(object, provider: profile.provider, streaming: streaming)
            if let reportedModel = chunk.model { model = reportedModel }
            if streaming {
                let content = safeDelta(chunk.content, pending: &pendingContent)
                let thought = safeDelta(chunk.thinking, pending: &pendingThinking)
                emit(content, thought)
            } else {
                emit(redact(chunk.content, key: key), redact(chunk.thinking, key: key))
            }
        }

        do {
            try Task.checkCancellation()
            let (bytes, response) = try await session.bytes(for: request, delegate: redirectGuard)
            defer { bytes.task.cancel() }
            guard let http = response as? HTTPURLResponse else {
                throw ServiceError("AI 服务返回了无效响应。")
            }
            guard (200..<300).contains(http.statusCode) else {
                var body = Data()
                for try await byte in bytes {
                    body.append(byte)
                    if body.count == 8192 { break }
                }
                let object = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any]
                throw httpError(http.statusCode, json: object, key: key)
            }
            if let hdrTid = nonEmpty(http.value(forHTTPHeaderField: "X-T3-Thread-Id")) {
                resolvedThreadId = redact(hdrTid, key: key)
            }

            var fallback: String?
            var sawData = false
            for try await line in bytes.lines {
                try Task.checkCancellation()
                if fallback != nil {
                    fallback?.append("\n" + line)
                    continue
                }
                let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
                if trimmed.isEmpty || trimmed.hasPrefix(":") { continue }
                if !sawData, trimmed.hasPrefix("{") || trimmed.hasPrefix("[") {
                    fallback = line
                    continue
                }
                guard trimmed.hasPrefix("data:") else { continue }
                sawData = true
                let payload = trimmed.dropFirst(5).trimmingCharacters(in: .whitespaces)
                if payload == "[DONE]" { break }
                if let object = (try? JSONSerialization.jsonObject(with: Data(payload.utf8))) as? [String: Any] {
                    try consume(object, streaming: true)
                }
            }
            try Task.checkCancellation()
            if let fallback {
                let object = (try? JSONSerialization.jsonObject(with: Data(fallback.utf8))) as? [String: Any]
                guard let object else { throw ServiceError("AI 服务返回了无效响应。") }
                try consume(object, streaming: false)
            }
            emit(pendingContent, pendingThinking)
            guard nonEmpty(reply) != nil || nonEmpty(thinking) != nil else {
                throw ServiceError("AI 服务未返回可用的回复，请检查模型设置或重试。")
            }
            return StreamChatResult(
                rawReply: reply, thinkingText: thinking,
                model: redact(model, key: key),
                latencyMs: Int((DispatchTime.now().uptimeNanoseconds - start) / 1_000_000),
                threadId: resolvedThreadId
            )
        } catch {
            try Task.checkCancellation()
            if error is CancellationError || (error as? URLError)?.code == .cancelled {
                throw CancellationError()
            }
            if let error = error as? URLError { throw connectionError(error) }
            throw ServiceError(redact(error.localizedDescription, key: key))
        }
    }

    private func streamChunk(_ object: [String: Any], provider: Provider, streaming: Bool)
        -> (content: String, thinking: String, model: String?) {
        func text(_ value: Any?) -> String? {
            (value as? String) ?? joinedText(value)
        }

        switch provider {
        case .openai:
            let choices = object["choices"] as? [[String: Any]]
            let choice = choices?.first
            let message = choice?[streaming ? "delta" : "message"] as? [String: Any]
            let thinking = ["reasoning_content", "thinking", "reasoning"]
                .compactMap { text(message?[$0]) }.first { !$0.isEmpty } ?? ""
            return (text(message?["content"]) ?? "", thinking, nonEmpty(object["model"]))
        case .gemini:
            let candidates = object["candidates"] as? [[String: Any]]
            let content = candidates?.first?["content"] as? [String: Any]
            let parts = content?["parts"] as? [[String: Any]] ?? []
            let reply = joinedText(parts.filter { $0["thought"] as? Bool != true }) ?? ""
            let thinking = joinedText(parts.filter { $0["thought"] as? Bool == true }) ?? ""
            return (reply, thinking, nonEmpty(object["modelVersion"]))
        }
    }

    private func requireModel(_ profile: Profile) throws {
        guard !profile.model.isEmpty else { throw ServiceError("请先检测并选择一个模型。") }
    }

    private func readApiKey(profileId: String?) throws -> String? {
        var query = keychainQuery(profileId: profileId)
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

    private func requiredApiKey(profileId: String) throws -> String {
        guard let key = try readApiKey(profileId: profileId), !key.isEmpty else {
            throw ServiceError("请先在 AI 设置中填写 API 密钥。")
        }
        return key
    }

    private func writeApiKey(_ key: String, profileId: String) throws {
        let keychainQuery = keychainQuery(profileId: profileId)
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

    private func deleteApiKey(profileId: String) throws {
        let status = SecItemDelete(keychainQuery(profileId: profileId) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw ServiceError("无法清除钥匙串中的 API 密钥。")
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

    private func endpoint(_ profile: Profile, models: Bool = false, stream: Bool = false) throws -> URL {
        let baseUrl = profile.baseUrl.isEmpty ? profile.provider.baseUrl : profile.baseUrl
        var components = try urlComponents(baseUrl, provider: profile.provider)
        var path = components.percentEncodedPath
        while path.hasSuffix("/") { path.removeLast() }
        switch profile.provider {
        case .openai:
            let suffixes = ["/chat/completions", "/models"]
            if let suffix = suffixes.first(where: { path.hasSuffix($0) }) {
                path.removeLast(suffix.count)
            } else if !path.hasSuffix("/v1") && !path.hasSuffix("/v1beta/openai") {
                path += "/v1"
            }
            path += models ? "/models" : "/chat/completions"
        case .gemini:
            if let range = path.range(of: "/models/", options: .backwards) {
                path = String(path[..<range.lowerBound])
            } else if path.hasSuffix("/models") {
                path.removeLast("/models".count)
            } else if path.hasSuffix(":generateContent") {
                path.removeLast(":generateContent".count)
            }
            path += "/models"
            if !models {
                let model = geminiModelId(profile.model)
                let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~"))
                guard !model.isEmpty, let encoded = model.addingPercentEncoding(withAllowedCharacters: allowed) else {
                    throw ServiceError("Gemini 模型名称无效。")
                }
                path += "/\(encoded):" + (stream ? "streamGenerateContent" : "generateContent")
                if stream {
                    var query = (components.queryItems ?? []).filter { $0.name != "alt" }
                    query.append(URLQueryItem(name: "alt", value: "sse"))
                    components.queryItems = query
                }
            }
        }
        components.percentEncodedPath = path
        guard let url = components.url else { throw ServiceError("API 地址无效。") }
        return url
    }

    private func completion(
        _ config: Profile, key: String, systemPrompt: String, messages: [[String: String]],
        test: Bool, sessionId: String? = nil
    ) async throws -> String {
        let request = try completionRequest(
            config, key: key, systemPrompt: systemPrompt, messages: messages, test: test, sessionId: sessionId
        )
        let json = try await responseObject(for: request, key: key)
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

    private func completionRequest(
        _ config: Profile, key: String, systemPrompt: String, messages: [[String: String]],
        test: Bool, stream: Bool = false, sessionId: String? = nil,
        contactId: String? = nil, threadId: String? = nil, newThread: Bool = false,
        ephemeral: Bool = false, modelOverride: String? = nil
    ) throws -> URLRequest {
        let effectiveModel = nonEmpty(modelOverride) ?? config.model
        var request = URLRequest(url: try endpoint(config, stream: stream), timeoutInterval: 120)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")

        if stream { request.setValue("text/event-stream, application/json", forHTTPHeaderField: "Accept") }
        authorize(&request, provider: config.provider, key: key)
        if config.provider == .openai,
           effectiveModel == "t3" || effectiveModel.hasPrefix("t3/") {
            if let session = sanitizedSessionId(sessionId) {
                request.setValue(session, forHTTPHeaderField: "X-Navi-Session")
            }
            if let cid = sanitizedSessionId(contactId) {
                request.setValue(cid, forHTTPHeaderField: "X-T3-Contact-Id")
            }
            if let tid = sanitizedSessionId(threadId) {
                request.setValue(tid, forHTTPHeaderField: "X-T3-Thread-Id")
            }
            if newThread {
                request.setValue("1", forHTTPHeaderField: "X-T3-New-Thread")
            }
            if ephemeral {
                request.setValue("1", forHTTPHeaderField: "X-Navi-Ephemeral")
            }
        }

        var body: [String: Any]
        switch config.provider {
        case .openai:
            let apiMessages: [[String: String]] = systemPrompt.isEmpty
                ? messages
                : [["role": "system", "content": systemPrompt]] + messages
            body = [
                "model": effectiveModel, "temperature": 0.6,
                "messages": apiMessages
            ]
            if test { body["max_tokens"] = 8 }
            if stream { body["stream"] = true }
        case .gemini:
            var generation: [String: Any] = ["temperature": 0.6]
            if test {
                generation["maxOutputTokens"] = 8
            } else if !stream {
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
        return request
    }

    private func authorize(_ request: inout URLRequest, provider: Provider, key: String) {
        switch provider {
        case .openai: request.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
        case .gemini: request.setValue(key, forHTTPHeaderField: "x-goog-api-key")
        }
    }

    private func responseObject(for request: URLRequest, key: String) async throws -> [String: Any]? {
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request, delegate: redirectGuard)
        } catch let error as URLError {
            throw connectionError(error)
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

        return json
    }

    private func connectionError(_ error: URLError) -> ServiceError {
        switch error.code {
        case .timedOut: return ServiceError("AI 请求超时，请稍后重试。")
        case .notConnectedToInternet, .networkConnectionLost:
            return ServiceError("网络连接已断开，请检查网络后重试。")
        case .badURL, .unsupportedURL: return ServiceError("API 地址无效。")
        case .appTransportSecurityRequiresSecureConnection:
            return ServiceError("iOS 阻止了不安全的 HTTP 连接，请使用 HTTPS 地址。")
        default: return ServiceError("无法连接 AI 服务，请检查网络和 API 地址。")
        }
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

    private func sanitizedSessionId(_ value: String?) -> String? {
        guard let raw = nonEmpty(value) else { return nil }
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._:-")
        let mapped = raw.unicodeScalars.map { allowed.contains($0) ? Character($0) : "_" }
        let trimmed = String(mapped.prefix(64))
        return trimmed.isEmpty ? nil : trimmed
    }

    private func nonEmpty(_ value: Any?) -> String? {
        guard let text = (value as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
              !text.isEmpty else { return nil }
        return text
    }

    private func geminiModelId(_ name: String) -> String {
        name.hasPrefix("models/") ? String(name.dropFirst("models/".count)) : name
    }

    private func uniqueModels(_ values: [String]) -> [String] {
        var seen: Set<String> = []
        return values.compactMap { nonEmpty($0) }.filter { seen.insert($0).inserted }
    }

    private func redact(_ value: String, key: String) -> String {
        guard !key.isEmpty else { return value }
        var result = value
        let unreserved = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~"))
        for allowed in [CharacterSet.alphanumerics, unreserved] {
            if let encoded = key.addingPercentEncoding(withAllowedCharacters: allowed), encoded != key {
                result = result.replacingOccurrences(of: encoded, with: "••••", options: .caseInsensitive)
            }
        }
        return result.replacingOccurrences(of: key, with: "••••")
    }
}
