import SwiftUI
import MapKit

private let navy = Color(red: 16/255, green: 44/255, blue: 89/255)
private let royal = Color(red: 20/255, green: 89/255, blue: 217/255)

@main
struct GPSEcuadorApp: App {
    @StateObject private var store = GPSStore()
    @Environment(\.scenePhase) private var scenePhase
    var body: some Scene {
        WindowGroup {
            ZStack {
                if store.signedIn { Dashboard(store: store) }
                else { LoginView(store: store) }
                if scenePhase != .active {
                    navy.ignoresSafeArea()
                    Image("Logo").resizable().scaledToFit().frame(width: 120, height: 120)
                        .accessibilityHidden(true)
                }
            }
            .tint(royal)
            .task(id: scenePhase) {
                guard scenePhase == .active else { return }
                while !Task.isCancelled {
                    if store.signedIn { await store.refresh() }
                    do { try await Task.sleep(for: .seconds(30)) } catch { return }
                }
            }
        }
    }
}

private struct LoginView: View {
    @ObservedObject var store: GPSStore
    @State private var email = ""
    @State private var password = ""
    @State private var factor = ""
    var body: some View {
        ScrollView {
            VStack(spacing: 18) {
                Image("Logo").resizable().scaledToFit().frame(width: 150, height: 150)
                    .accessibilityHidden(true)
                Text("GPS Ecuador").font(.largeTitle.bold()).foregroundStyle(navy)
                TextField("Correo electrónico", text: $email)
                    .textContentType(.emailAddress).keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
                    .textFieldStyle(.roundedBorder)
                SecureField("Contraseña", text:$password).textContentType(.password).textFieldStyle(.roundedBorder)
                if store.requiresFactor {
                    SecureField("Código de verificación o recuperación", text:$factor).textContentType(.oneTimeCode).textInputAutocapitalization(.never).textFieldStyle(.roundedBorder)
                }
                Button {
                    let pass = password, code = factor.trimmingCharacters(in:.whitespacesAndNewlines)
                    password = ""; factor = ""
                    Task { await store.signIn(email: email.trimmingCharacters(in:.whitespacesAndNewlines),password:pass,factor:code) }
                } label: {
                    if store.busy { ProgressView().tint(.white).frame(maxWidth:.infinity) }
                    else { Text("Iniciar sesión").frame(maxWidth:.infinity) }
                }
                .buttonStyle(.borderedProminent)
                .disabled(store.busy || email.isEmpty || password.isEmpty)
                Link("¿Olvidaste tu contraseña? / Recuperar cuenta", destination: URL(string:"https://api.gpsecuadorpro.com/api/customer/portal")!)
                    .font(.callout)
                if !store.message.isEmpty { Text(store.message).font(.callout).foregroundStyle(.secondary).accessibilityAddTraits(.updatesFrequently) }
            }
            .padding(24).frame(maxWidth: 440).frame(maxWidth:.infinity)
        }
        .scrollDismissesKeyboard(.interactively)
    }
}

private struct Dashboard: View {
    @ObservedObject var store: GPSStore
    var body: some View {
        TabView {
            NavigationStack { LiveView(store:store).navigationTitle("Mis vehículos") }
                .tabItem { Label("Mapa", systemImage:"map") }
            NavigationStack { HistoryView(store:store).navigationTitle("Historial") }
                .tabItem { Label("Historial", systemImage:"clock") }
            NavigationStack {
                Form {
                    Section("Cuenta") {
                        Text("Sesión privada")
                        Text("La autenticación y los permisos se verifican en el servidor. Esta aplicación no registra la ubicación de tu teléfono.")
                        Button("Cerrar sesión", role:.destructive) { Task { await store.signOut() } }
                    }
                    Section("Soporte") {
                        Link("Abrir portal privado", destination:URL(string:"https://api.gpsecuadorpro.com/api/customer/portal")!)
                        Link("Política de privacidad", destination:URL(string:"https://gpsecuadorpro.com/privacy.html")!)
                        Link("Eliminar cuenta y datos", destination:URL(string:"https://gpsecuadorpro.com/delete-account.html")!)
                    }
                }.navigationTitle("Cuenta")
            }.tabItem { Label("Cuenta", systemImage:"person.crop.circle") }
        }
    }
}

private struct LiveView: View {
    @ObservedObject var store: GPSStore
    @State private var selection: Int?
    @State private var mapAllowed = false
    @State private var mapConsent = false
    @State private var satellite = false
    private var point: GPSPoint? { store.positions.first(where: {$0.vehicleId == selection}) }
    var body: some View {
        ScrollView {
            VStack(alignment:.leading, spacing:14) {
                Picker("Vehículo autorizado", selection:$selection) {
                    Text("Seleccionar").tag(Int?.none)
                    ForEach(store.vehicles) { vehicle in Text(vehicle.name).tag(Optional(vehicle.id)) }
                }.pickerStyle(.menu)
                if !store.message.isEmpty { Text(store.message).foregroundStyle(.secondary) }
                if let point {
                    let recent = point.date.map { let age = Date().timeIntervalSince($0); return age >= 0 && age <= 120 } ?? false
                    VStack(alignment:.leading,spacing:8) {
                        Text(recent ? "Reporte reciente" : "Último reporte no reciente").font(.headline)
                        if let date = point.date { Text(date.formatted(date:.abbreviated,time:.standard)) }
                        else { Text("Fecha no disponible") }
                        if let speed = point.speedKmh { Text("\(speed.formatted(.number.precision(.fractionLength(0...1)))) km/h").font(.title2.bold()) }
                        else { Text("Velocidad no disponible") }
                        if let c = point.coordinate {
                            Text("Lat: \(c.latitude.formatted(.number.precision(.fractionLength(5))))  ·  Lon: \(c.longitude.formatted(.number.precision(.fractionLength(5))))")
                                .font(.caption.monospacedDigit())
                            if mapAllowed {
                                Picker("Estilo del mapa", selection:$satellite) {
                                    Text("Calles").tag(false);Text("Satélite").tag(true)
                                }.pickerStyle(.segmented)
                                LastPositionMap(coordinate:c,name:store.vehicles.first(where:{$0.id==selection})?.name ?? "Vehículo",satellite:satellite)
                                    .frame(height:330).clipShape(RoundedRectangle(cornerRadius:16))
                                    .id(point.id)
                                Button("Ocultar mapa") { mapAllowed = false }
                            } else { Button("Mostrar mapa") { mapConsent = true }.buttonStyle(.borderedProminent) }
                        }
                        Text("La última posición recibida no garantiza dónde está actualmente el vehículo.").font(.caption).foregroundStyle(.secondary)
                    }.padding().frame(maxWidth:.infinity,alignment:.leading)
                        .background(.thinMaterial,in:RoundedRectangle(cornerRadius:16))
                } else { Text("Sin posición autorizada disponible.").foregroundStyle(.secondary) }
                if let refreshed = store.refreshed { Text("Última consulta: \(refreshed.formatted(date:.omitted,time:.standard))").font(.caption).foregroundStyle(.secondary) }
                Button("Actualizar ahora") { Task { await store.refresh() } }.buttonStyle(.bordered)
            }.padding()
        }
        .refreshable { await store.refresh() }
        .onAppear { alignSelection() }
        .onChange(of:store.vehicles) { _,_ in alignSelection() }
        .onChange(of:selection) { _,_ in mapAllowed = false }
        .confirmationDialog("Mapa de Apple",isPresented:$mapConsent,titleVisibility:.visible) {
            Button("Mostrar última ubicación en el mapa") { mapAllowed = true }
            Button("Cancelar",role:.cancel) {}
        } message: { Text("Apple Maps carga la zona del mapa. Puedes consultar los datos textuales sin abrirlo.") }
    }
    private func alignSelection() {
        if !store.vehicles.contains(where: {$0.id == selection}) { selection = store.vehicles.first?.id; mapAllowed = false }
    }
}
private struct LastPositionMap: View {
    let coordinate: CLLocationCoordinate2D
    let name: String
    let satellite: Bool
    var body: some View {
        Map(initialPosition:.region(MKCoordinateRegion(center:coordinate,latitudinalMeters:1200,longitudinalMeters:1200))) {
            Marker(name, coordinate:coordinate)
        }
        .mapStyle(satellite ? .hybrid : .standard)
    }
}
private struct HistoryView: View {
    @ObservedObject var store: GPSStore
    @State private var selection: Int?
    @State private var days = 1
    var body: some View {
        List {
            Section("Consulta") {
                Picker("Vehículo",selection:$selection) {
                    Text("Seleccionar").tag(Int?.none)
                    ForEach(store.vehicles) { vehicle in Text(vehicle.name).tag(Optional(vehicle.id)) }
                }
                Picker("Período",selection:$days) {
                    Text("24 horas").tag(1); Text("7 días").tag(7); Text("30 días").tag(30)
                }
                Button("Consultar") { if let selection { Task { await store.loadHistory(vehicle:selection,days:days) } } }
                    .disabled(selection == nil)
                Text(store.historyMessage).font(.caption).foregroundStyle(.secondary)
            }
            Section("Registros del vehículo") {
                ForEach(Array((store.historyVehicle == selection ? store.history : []).enumerated()),id:\.offset) { _,p in
                    VStack(alignment:.leading,spacing:4) {
                        Text(p.date?.formatted(date:.abbreviated,time:.standard) ?? "Fecha no disponible").font(.headline)
                        if let c=p.coordinate { Text("\(c.latitude.formatted(.number.precision(.fractionLength(5)))), \(c.longitude.formatted(.number.precision(.fractionLength(5))))").font(.footnote.monospacedDigit()) }
                        if let speed=p.speedKmh { Text("\(speed.formatted(.number.precision(.fractionLength(0...1)))) km/h").font(.caption) }
                    }
                }
            }
        }
        .onAppear { alignSelection() }
        .onChange(of:store.vehicles) { _,_ in alignSelection() }
        .task(id:"\(selection ?? -1)-\(days)") { if let selection { await store.loadHistory(vehicle:selection,days:days) } }
    }
    private func alignSelection() {
        if !store.vehicles.contains(where: {$0.id == selection}) { selection=store.vehicles.first?.id }
    }
}
