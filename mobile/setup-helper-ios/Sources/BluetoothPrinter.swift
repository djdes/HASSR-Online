import CoreBluetooth
import Combine
import Foundation

struct WriteBuffer {
    private(set) var data = Data()
    private(set) var offset = 0
    var isEmpty: Bool { offset >= data.count }
    var progress: Double { data.isEmpty ? 0 : Double(offset) / Double(data.count) }
    mutating func begin(_ payload: Data) throws {
        guard isEmpty else { throw HelperError.busy }
        guard !payload.isEmpty, payload.count <= 150_000 else { throw HelperError.invalidBitmap }
        data = payload; offset = 0
    }
    func next(limit: Int) -> Data { data.subdata(in: offset..<min(data.count, offset + max(1, limit))) }
    mutating func advance(_ count: Int) { offset = min(data.count, offset + max(0, count)) }
    mutating func clear() { data = Data(); offset = 0 }
}

struct FoundPrinter: Identifiable {
    let peripheral: CBPeripheral
    let name: String
    var id: UUID { peripheral.identifier }
}

final class BluetoothPrinter: NSObject, ObservableObject, CBCentralManagerDelegate, CBPeripheralDelegate {
    @Published private(set) var devices: [FoundPrinter] = []
    @Published private(set) var status = L("printerIdle")
    @Published private(set) var scanning = false
    @Published private(set) var connecting = false
    @Published private(set) var connected = false
    @Published private(set) var sending = false
    @Published private(set) var progress = 0.0
    @Published private(set) var printerName = ""
    @Published var error: String?
    private var central: CBCentralManager?
    private var peripheral: CBPeripheral?
    private var characteristic: CBCharacteristic?
    private var buffer = WriteBuffer()
    private var pendingBytes = 0
    private var pendingServices = 0
    private var candidates: [CBCharacteristic] = []
    private var timeout: DispatchWorkItem?
    private var completion: (() -> Void)?
    private let known: [(String, String)] = [
        ("49535343-FE7D-4AE5-8FA9-9FAFD205E455", "49535343-8841-43F4-A8D4-ECBE34729BB3"),
        ("18F0", "2AF1"), ("FF00", "FF02"), ("FFE0", "FFE1"),
        ("E7810A71-73AE-499D-8C15-FAA9AEF0C3F2", "BEF8D6C9-9C21-4C9E-B632-BD58C1009F9F")
    ]

    func scan() {
        guard !sending, !connecting else { return }
        devices = []; error = nil
        if central == nil { central = CBCentralManager(delegate: self, queue: .main); return }
        guard central?.state == .poweredOn else { status = L("bluetoothUnavailable"); return }
        scanning = true; status = L("scanning")
        central?.scanForPeripherals(withServices: nil, options: [CBCentralManagerScanOptionAllowDuplicatesKey: false])
        arm(seconds: 15) { [weak self] in self?.stopScan() }
    }

    func stopScan() { central?.stopScan(); scanning = false; if !connected && !connecting { status = L("scanFinished") } }

    func connect(_ device: FoundPrinter) {
        guard !sending, !connecting else { return }
        stopScan(); disconnect()
        peripheral = device.peripheral; printerName = device.name
        device.peripheral.delegate = self
        connecting = true; status = L("connecting")
        central?.connect(device.peripheral)
        arm(seconds: 20) { [weak self] in self?.fail(HelperError.timeout) }
    }

    func disconnect() {
        timeout?.cancel()
        if let peripheral { central?.cancelPeripheralConnection(peripheral) }
        peripheral = nil; characteristic = nil; connected = false; connecting = false
        sending = false; buffer.clear(); pendingBytes = 0; completion = nil; status = L("printerIdle")
    }

    func send(_ payload: Data, completion: @escaping () -> Void) {
        do {
            guard connected else { throw HelperError.disconnected }
            guard !sending else { throw HelperError.busy }
            try buffer.begin(payload)
            self.completion = completion; sending = true; progress = 0; status = L("sending")
            armTransferTimeout(); pump()
        } catch { self.error = error.localizedDescription }
    }

    private func arm(seconds: Double, action: @escaping () -> Void) {
        timeout?.cancel(); let work = DispatchWorkItem(block: action); timeout = work
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: work)
    }
    private func armTransferTimeout() { arm(seconds: 30) { [weak self] in self?.fail(HelperError.timeout) } }
    private func fail(_ error: Error) { disconnect(); self.error = error.localizedDescription; status = L("transferFailed") }

    private func pump() {
        guard sending, let peripheral, let characteristic else { return }
        let type: CBCharacteristicWriteType = characteristic.properties.contains(.write) ? .withResponse : .withoutResponse
        let chunk = min(180, max(1, peripheral.maximumWriteValueLength(for: type)))
        if type == .withResponse {
            guard pendingBytes == 0 else { return }
            if buffer.isEmpty { finish(); return }
            let packet = buffer.next(limit: chunk); pendingBytes = packet.count
            peripheral.writeValue(packet, for: characteristic, type: type)
        } else {
            while peripheral.canSendWriteWithoutResponse && !buffer.isEmpty {
                let packet = buffer.next(limit: chunk)
                peripheral.writeValue(packet, for: characteristic, type: type)
                buffer.advance(packet.count); progress = buffer.progress; armTransferTimeout()
            }
            if buffer.isEmpty { finish() }
        }
    }

    private func finish() {
        timeout?.cancel(); sending = false; progress = 1; buffer.clear(); status = L("sentNotConfirmed")
        let callback = completion; completion = nil; callback?()
    }

    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        if central.state == .poweredOn { if !connected && !connecting { scan() } }
        else { stopScan(); disconnect(); status = L("bluetoothUnavailable") }
    }
    func centralManager(_ central: CBCentralManager, didDiscover peripheral: CBPeripheral, advertisementData: [String: Any], rssi RSSI: NSNumber) {
        guard scanning, advertisementData[CBAdvertisementDataIsConnectable] as? Bool != false,
              let name = (advertisementData[CBAdvertisementDataLocalNameKey] as? String) ?? peripheral.name,
              !name.isEmpty, !devices.contains(where: { $0.id == peripheral.identifier }) else { return }
        devices.append(FoundPrinter(peripheral: peripheral, name: name))
    }
    func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        guard self.peripheral?.identifier == peripheral.identifier else { return }
        candidates = []; pendingServices = 0; peripheral.discoverServices(known.map { CBUUID(string: $0.0) })
    }
    func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?) {
        guard self.peripheral?.identifier == peripheral.identifier else { return }
        fail(error ?? HelperError.disconnected)
    }
    func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?) {
        guard self.peripheral?.identifier == peripheral.identifier else { return }
        let wasSending = sending; disconnect()
        if wasSending { self.error = L("transferInterrupted") }
    }
    func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        guard self.peripheral?.identifier == peripheral.identifier else { return }
        if let error { fail(error); return }
        let services = peripheral.services ?? []
        guard !services.isEmpty else { fail(HelperError.unsupportedPrinter); return }
        pendingServices = services.count
        for service in services { peripheral.discoverCharacteristics(nil, for: service) }
    }
    func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        guard self.peripheral?.identifier == peripheral.identifier else { return }
        if let error { fail(error); return }
        for pair in known where service.uuid == CBUUID(string: pair.0) {
            candidates += (service.characteristics ?? []).filter {
                $0.uuid == CBUUID(string: pair.1) && ($0.properties.contains(.write) || $0.properties.contains(.writeWithoutResponse))
            }
        }
        pendingServices -= 1
        if pendingServices == 0 {
            guard let candidate = candidates.first else { fail(HelperError.unsupportedPrinter); return }
            characteristic = candidate; connected = true; connecting = false; timeout?.cancel(); status = L("printerConnected")
        }
    }
    func peripheral(_ peripheral: CBPeripheral, didWriteValueFor characteristic: CBCharacteristic, error: Error?) {
        guard self.peripheral?.identifier == peripheral.identifier, self.characteristic?.uuid == characteristic.uuid, sending else { return }
        if let error { fail(error); return }
        buffer.advance(pendingBytes); pendingBytes = 0; progress = buffer.progress; armTransferTimeout(); pump()
    }
    func peripheralIsReady(toSendWriteWithoutResponse peripheral: CBPeripheral) {
        guard self.peripheral?.identifier == peripheral.identifier else { return }; pump()
    }
}
