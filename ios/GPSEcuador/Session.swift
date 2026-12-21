import Foundation
import SwiftUI

@MainActor
final class GPSStore: ObservableObject {
    @Published private(set) var signedIn = false
    @Published private(set) var requiresFactor = false
    @Published private(set) var busy = false
    @Published var message = ""
    @Published private(set) var vehicles: [GPSVehicle] = []
    @Published private(set) var positions: [GPSPoint] = []
    @Published private(set) var history: [GPSPoint] = []
    @Published private(set) var historyMessage = ""
    @Published private(set) var refreshed: Date?
    @Published private(set) var generation = 0
    private var historyGeneration = 0
    private var refreshGeneration = 0
    @Published private(set) var historyVehicle: Int?
    private var token: String?
    private let api = GPSAPI()
    func signIn(email: String, password: String, factor: String) async {
        guard !busy, !signedIn, !email.isEmpty, !password.isEmpty else { return }
        generation += 1
        let run = generation
        busy = true; message = "Verificando…"
        defer { if run == generation { busy = false } }
        do {
            let result = try await api.login(email: email, password: password, factor: factor)
            guard run == generation, !Task.isCancelled else { await api.logout(token:result.token); return }
            token = result.token; signedIn = true; requiresFactor = false
            message = ""; busy = false
            await refresh()
        } catch GPSAPIError.secondFactorRequired {
            guard run == generation else { return }
            requiresFactor = true; message = "Escribe de nuevo la contraseña y el código de verificación o recuperación."
        } catch {
            guard run == generation else { return }
            message = "No se pudo iniciar sesión. Revisa tus datos, código y conexión."
        }
    }
    func refresh() async {
        guard let session = token else { return }
        refreshGeneration += 1
        let query = refreshGeneration, run = generation
        // Clear older results before validating access again.
        positions = []; refreshed = nil; message = "Consultando vehículos…"
        do {
            let authorized = try await api.vehicles(token: session)
            let latest = try await api.positions(token: session)
            guard run == generation, query == refreshGeneration, session == token, !Task.isCancelled else { return }
            let ids = Set(authorized.map(\.id))
            vehicles = authorized
            if let historyVehicle, !ids.contains(historyVehicle) { historyGeneration += 1; history = []; historyMessage = "Vehículo no autorizado." }
            positions = latest.filter { $0.vehicleId.map(ids.contains) ?? false }
            refreshed = Date(); message = authorized.isEmpty ? "No tienes vehículos autorizados." : ""
        } catch GPSAPIError.http(let status) where status == 401 {
            if run == generation { await signOut(); message = "Tu sesión expiró." }
        } catch {
            if run == generation && query == refreshGeneration { vehicles = []; positions = []; history = []; message = "No se pudieron validar los datos. Comprueba la conexión." }
        }
    }
    func loadHistory(vehicle: Int, days: Int) async {
        historyGeneration += 1
        let query = historyGeneration, run = generation
        historyVehicle = vehicle
        history = []; historyMessage = "Consultando historial…"
        guard let session = token, vehicles.contains(where: {$0.id == vehicle}) else { historyMessage = "Selecciona un vehículo autorizado."; return }
        do {
            let authorized = try await api.vehicles(token:session)
            guard authorized.contains(where: {$0.id == vehicle}) else {
                if query == historyGeneration { historyMessage = "Vehículo no autorizado." }
                return
            }
            let points = try await api.history(token:session,vehicle:vehicle,days:days)
            guard run == generation, query == historyGeneration, session == token, !Task.isCancelled else { return }
            history = points
            historyMessage = points.isEmpty ? "No hay posiciones para este período." : "Hasta 500 registros del período. No confirma la ubicación actual."
        } catch GPSAPIError.http(let status) where status == 401 {
            if run == generation { await signOut(); message = "Tu sesión expiró." }
        } catch {
            if run == generation && query == historyGeneration { historyMessage = "Historial no disponible."; history = [] }
        }
    }
    func signOut() async {
        let old = token
        token = nil; generation += 1; historyGeneration += 1; refreshGeneration += 1; historyVehicle = nil
        signedIn = false; requiresFactor = false; busy = false; vehicles = []; positions = []; history = []
        refreshed = nil; message = ""; historyMessage = ""
        if let old { await api.logout(token:old) }
    }
}
