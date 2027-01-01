#if canImport(React)
import Foundation
import React
import WidgetKit

/// React Native bridge for the snapshot-only WidgetKit integration.
///
/// The app writes the sanitized `/api/feed/widget` JSON into a complete
/// protection file inside the shared App Group container. No session token,
/// API token or server URL is stored in UserDefaults. If the App Group
/// entitlement is unavailable (for example a SideStore build without it),
/// every method fails softly and never blocks login or the main app.
@objc(KairosWidgetBridge)
final class KairosWidgetBridge: NSObject {
    private static let appGroupId = KairosGroup.identifier
    private static let snapshotFileName = "kairos_widget_snapshot.json"
    private static let maxSnapshotBytes = 64 * 1024
    private static let legacyDefaultsKeys = [
        "kairos_widget_token",
        "kairos_widget_cache_v1",
        "kairos_server_url",
    ]

    @objc static func requiresMainQueueSetup() -> Bool {
        false
    }

    private static func snapshotURL() -> URL? {
        guard let appGroupId, let container = FileManager.default.containerURL(
            forSecurityApplicationGroupIdentifier: appGroupId
        ) else {
            return nil
        }
        return container.appendingPathComponent(snapshotFileName, isDirectory: false)
    }

    private static func purgeLegacyDefaults() {
        let suites: [UserDefaults?] = [
            UserDefaults.standard,
            appGroupId.flatMap { UserDefaults(suiteName: $0) },
        ]
        for defaults in suites.compactMap({ $0 }) {
            for key in legacyDefaultsKeys {
                defaults.removeObject(forKey: key)
            }
        }
    }

    private static func reloadWidgets() {
        WidgetCenter.shared.reloadAllTimelines()
    }

    @objc func writeSnapshot(
        _ snapshotJSON: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        Self.purgeLegacyDefaults()

        guard let data = snapshotJSON.data(using: .utf8) else {
            reject("E_SNAPSHOT", "Snapshot del widget inválido.", nil)
            return
        }
        guard data.count > 0 && data.count <= Self.maxSnapshotBytes else {
            reject("E_SNAPSHOT", "Snapshot del widget inválido.", nil)
            return
        }
        guard let payload = try? JSONDecoder().decode(WidgetPayload.self, from: data) else {
            reject("E_SNAPSHOT", "Snapshot del widget inválido.", nil)
            return
        }

        guard let url = Self.snapshotURL() else {
            // SideStore sin App Group: el widget queda sin configurar, la app sigue.
            resolve(false)
            return
        }

        do {
            try data.write(to: url, options: [.atomic, .completeFileProtection])
            let summaryURL = url.deletingLastPathComponent().appendingPathComponent(KairosSummary.filename)
            let summary = try JSONEncoder().encode(KairosSummary(payload))
            try summary.write(to: summaryURL, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            Self.reloadWidgets()
            resolve(true)
        } catch {
            reject("E_WRITE", "No se pudo guardar el snapshot del widget.", error as NSError)
        }
    }

    @objc func clearSnapshot(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        Self.purgeLegacyDefaults()

        guard let url = Self.snapshotURL() else {
            resolve(false)
            return
        }

        let summaryURL = url.deletingLastPathComponent().appendingPathComponent(KairosSummary.filename)
        var failure: NSError?
        for file in [summaryURL, url] {
            do {
                try FileManager.default.removeItem(at: file)
            } catch let error as NSError {
                if error.domain != NSCocoaErrorDomain || error.code != NSFileNoSuchFileError {
                    failure = error
                }
            }
        }
        Self.reloadWidgets()
        if let failure {
            reject("E_CLEAR", "No se pudo limpiar el snapshot del widget.", failure)
        } else {
            resolve(true)
        }
    }

    @objc func hasSnapshot(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        Self.purgeLegacyDefaults()
        guard let url = Self.snapshotURL() else {
            resolve(false)
            return
        }
        resolve(FileManager.default.fileExists(atPath: url.path))
    }
}
#endif
