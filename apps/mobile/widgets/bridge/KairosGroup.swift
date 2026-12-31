import Foundation

// Both targets must derive the group from the signed host, never the .appex ID.
enum KairosGroup {
    static let original = "group.com.akit4.kairos"

    static func candidates(hostID: String?, declared: [String]) -> [String] {
        let suffix = ".KairosWidgets"
        let parentID = hostID.map { $0.hasSuffix(suffix) ? String($0.dropLast(suffix.count)) : $0 }
        let signed = parentID.map { "group." + $0 } ?? original
        return ([signed] + declared + [original]).filter {
            $0 == original || $0.hasPrefix(original + ".")
        }
    }

    static let identifier: String? = {
        let bundle = Bundle.main
        let host = bundle.bundleURL.pathExtension == "appex"
            ? Bundle(url: bundle.bundleURL.deletingLastPathComponent().deletingLastPathComponent())
            : bundle
        let declared = host?.object(forInfoDictionaryKey: "ALTAppGroups") as? [String] ?? []
        return candidates(hostID: host?.bundleIdentifier ?? bundle.bundleIdentifier, declared: declared).first {
            FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: $0) != nil
        }
    }()
}
