import Foundation
import CoreLocation

enum GPSAPIError: Error {
    case http(Int), invalidResponse, secondFactorRequired
}
struct LoginResponse: Decodable {
    let token: String
    let role: String?
}
struct GPSVehicle: Decodable, Identifiable, Hashable {
    let id: Int
    let name: String
}
struct VehicleResponse: Decodable { let vehicles: [GPSVehicle] }
struct GPSPoint: Decodable, Identifiable {
    let vehicleId: Int?
    let latitude: Double?
    let longitude: Double?
    let speedKmh: Double?
    let recordedAt: String
    var id: String { "\(vehicleId ?? 0):\(recordedAt):\(latitude ?? 0):\(longitude ?? 0)" }
    var date: Date? {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let result = formatter.date(from: recordedAt) { return result }
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.date(from: recordedAt)
    }
    var coordinate: CLLocationCoordinate2D? {
        guard let latitude, let longitude, latitude.isFinite, longitude.isFinite,
              (-90...90).contains(latitude), (-180...180).contains(longitude) else { return nil }
        return CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
    }
    private enum CodingKeys: String, CodingKey { case vehicleId, latitude, longitude, speedKmh, recordedAt }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        vehicleId = try c.decodeIfPresent(Int.self, forKey: .vehicleId)
        recordedAt = try c.decode(String.self, forKey: .recordedAt)
        func number(_ key: CodingKeys) -> Double? {
            if let value = try? c.decode(Double.self, forKey: key), value.isFinite { return value }
            if let value = try? c.decode(String.self, forKey: key), let parsed = Double(value), parsed.isFinite { return parsed }
            return nil
        }
        latitude = number(.latitude)
        longitude = number(.longitude)
        speedKmh = number(.speedKmh)
    }
}
struct PositionResponse: Decodable { let positions: [GPSPoint] }
private final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
final class GPSAPI {
    private let base = URL(string: "https://api.gpsecuadorpro.com/api/customer")!
    private let session: URLSession
    init() {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.timeoutIntervalForRequest = 15
        session = URLSession(configuration: configuration, delegate: NoRedirect(), delegateQueue: nil)
    }
    private func send(path: String, method: String = "GET", query: [URLQueryItem] = [], body: [String: String]? = nil, token: String? = nil) async throws -> Data {
        var components = URLComponents(url: base.appendingPathComponent(path), resolvingAgainstBaseURL: false)!
        if !query.isEmpty { components.queryItems = query }
        guard let url = components.url, url.scheme == "https", url.host == base.host else { throw GPSAPIError.invalidResponse }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("no-store", forHTTPHeaderField: "Cache-Control")
        if let token { request.setValue("Bearer "+token, forHTTPHeaderField: "Authorization") }
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONEncoder().encode(body)
        }
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw GPSAPIError.invalidResponse }
        if http.statusCode == 428 && path == "login" { throw GPSAPIError.secondFactorRequired }
        guard (200..<300).contains(http.statusCode) else { throw GPSAPIError.http(http.statusCode) }
        return data
    }
    func login(email: String, password: String, factor: String) async throws -> LoginResponse {
        var body = ["email": email, "password": password]
        if !factor.isEmpty { body["secondFactor"] = factor }
        let response = try JSONDecoder().decode(LoginResponse.self, from: await send(path: "login", method: "POST", body: body))
        guard response.token.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil else { throw GPSAPIError.invalidResponse }
        return response
    }
    func vehicles(token: String) async throws -> [GPSVehicle] {
        try JSONDecoder().decode(VehicleResponse.self, from: await send(path: "vehicles", token: token)).vehicles
    }
    func positions(token: String) async throws -> [GPSPoint] {
        try JSONDecoder().decode(PositionResponse.self, from: await send(path: "positions", token: token)).positions
    }
    func history(token: String, vehicle: Int, days: Int) async throws -> [GPSPoint] {
        let end = Date(), start = end.addingTimeInterval(-Double(min(30,max(1,days))) * 86400)
        let formatter = ISO8601DateFormatter()
        let query = [URLQueryItem(name: "vehicleId", value: String(vehicle)), URLQueryItem(name: "from", value: formatter.string(from:start)), URLQueryItem(name: "to", value: formatter.string(from:end))]
        return try JSONDecoder().decode(PositionResponse.self, from: await send(path:"history",query:query,token:token)).positions
    }
    func logout(token: String) async { _ = try? await send(path: "logout", method: "POST", token: token) }
}
