import AppIntents
import Foundation

@available(iOS 17.0, *)
struct CompleteReminderIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Completar aviso"
    static var isDiscoverable: Bool { false }
    static var openAppWhenRun: Bool { false }
    static var authenticationPolicy: IntentAuthenticationPolicy { .requiresLocalDeviceAuthentication }

    @Parameter(title: "Aviso") var action: String

    init() {}
    init(action: String) { self.action = action }

    func perform() async throws -> some IntentResult {
        try await complete()
        return .result()
    }

    private func complete() async throws {
        #if KAIROS_WIDGET
        // LiveActivityIntent runs in the host app. Never authenticate in the extension.
        throw URLError(.userAuthenticationRequired)
        #else
        try await ReminderActions.complete(action)
        #endif
    }
}
