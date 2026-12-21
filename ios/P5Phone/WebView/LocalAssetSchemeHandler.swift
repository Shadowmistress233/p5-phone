import Foundation
import WebKit

final class LocalAssetSchemeHandler: NSObject, WKURLSchemeHandler {
    static let entryURL = URL(string: "p5app://local/index.html")!

    private let root = Bundle.main.bundleURL
        .appendingPathComponent("WebApp", isDirectory: true)
        .resolvingSymlinksInPath().standardizedFileURL

    private static let mimeTypes = [
        "html": "text/html; charset=utf-8",
        "css": "text/css; charset=utf-8",
        "js": "application/javascript; charset=utf-8",
        "json": "application/json; charset=utf-8",
        "svg": "image/svg+xml",
        "png": "image/png",
        "jpg": "image/jpeg",
        "jpeg": "image/jpeg",
        "woff2": "font/woff2",
        "webmanifest": "application/manifest+json; charset=utf-8"
    ]

    static func isLocal(_ url: URL) -> Bool {
        url.scheme == "p5app" && url.host == "local" &&
            url.user == nil && url.password == nil && url.port == nil
    }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, Self.isLocal(url),
              let encodedPath = URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedPath,
              let path = encodedPath.removingPercentEncoding else {
            task.didFailWithError(URLError(.badURL))
            return
        }

        let parts = path.split(separator: "/")
        guard !parts.contains("."), !parts.contains(".."),
              !path.contains("\\"), !path.contains("\0") else {
            task.didFailWithError(URLError(.noPermissionsToReadFile))
            return
        }

        var file = root.appendingPathComponent(parts.isEmpty ? "index.html" : parts.joined(separator: "/"))
            .resolvingSymlinksInPath().standardizedFileURL
        guard file.path.hasPrefix(root.path + "/") else {
            task.didFailWithError(URLError(.noPermissionsToReadFile))
            return
        }

        // Missing page routes use the app shell. Missing scripts and data fail as assets.
        if !FileManager.default.fileExists(atPath: file.path),
           file.pathExtension.isEmpty || file.pathExtension == "html" {
            file = root.appendingPathComponent("index.html").resolvingSymlinksInPath().standardizedFileURL
        }

        guard file.path.hasPrefix(root.path + "/"), let data = try? Data(contentsOf: file),
              let response = HTTPURLResponse(
                url: url, statusCode: 200, httpVersion: nil,
                headerFields: [
                    "Content-Type": Self.mimeTypes[file.pathExtension.lowercased()] ?? "application/octet-stream",
                    "Content-Length": String(data.count),
                    "Access-Control-Allow-Origin": "*"
                ]
              ) else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }

        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
        // Bundle reads complete synchronously in start.
    }
}
