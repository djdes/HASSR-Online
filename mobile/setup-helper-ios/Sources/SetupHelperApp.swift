import SwiftUI

@main struct SetupHelperApp: App {
    @StateObject private var store: HelperStore
    @StateObject private var printer = BluetoothPrinter()
    init() {
        // UI tests get an isolated store without modifying normal user data.
        let args = ProcessInfo.processInfo.arguments
        if args.contains("--ui-testing") {
            let directory = FileManager.default.temporaryDirectory.appendingPathComponent("SetupHelperUITest")
            if args.contains("--reset") { try? FileManager.default.removeItem(at: directory) }
            _store = StateObject(wrappedValue: HelperStore(directory: directory))
        } else { _store = StateObject(wrappedValue: HelperStore()) }
    }
    private var testAppearance: ColorScheme? {
        let args = ProcessInfo.processInfo.arguments
        guard args.contains("--ui-testing") else { return nil }
        return args.contains("--dark") ? .dark : .light
    }
    @ViewBuilder private var root: some View {
        if ProcessInfo.processInfo.arguments.contains("--ui-testing") && ProcessInfo.processInfo.arguments.contains("--large-text") {
            RootView().dynamicTypeSize(.accessibility3)
        } else { RootView() }
    }
    var body: some Scene {
        WindowGroup {
            root.environmentObject(store).environmentObject(printer)
                .tint(Color(red: 85 / 255, green: 102 / 255, blue: 246 / 255))
                .preferredColorScheme(testAppearance)
        }
    }
}

struct RootView: View {
    @EnvironmentObject private var store: HelperStore
    var body: some View {
        TabView {
            NavigationStack { TemplateList() }.tabItem { Label(L("templates"), systemImage: "tag") }.accessibilityIdentifier("templatesTab")
            NavigationStack { HistoryView() }.tabItem { Label(L("history"), systemImage: "clock") }.accessibilityIdentifier("historyTab")
            NavigationStack { SettingsView() }.tabItem { Label(L("settings"), systemImage: "gearshape") }.accessibilityIdentifier("settingsTab")
        }
        .alert(L("error"), isPresented: Binding(get: { store.error != nil }, set: { if !$0 { store.error = nil } })) {
            Button(L("ok")) { store.error = nil }
        } message: { Text(store.error ?? "") }
    }
}

struct TemplateList: View {
    @EnvironmentObject private var store: HelperStore
    @State private var search = ""
    @State private var newLayout: LabelTemplate?
    var body: some View {
        List {
            Section {
                Text(L("offlineIntro")).font(.subheadline).foregroundStyle(.secondary)
                NavigationLink { PrinterView() } label: { Label(L("printer"), systemImage: "printer") }
            }
            Section(L("templates")) {
                ForEach(store.templates.filter { search.isEmpty || L($0.title).localizedCaseInsensitiveContains(search) }) { template in
                    NavigationLink {
                        ComposerView(template: template)
                    } label: {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(L(template.title)).font(.headline)
                            Text("\(Int(template.size.width))×\(Int(template.size.height)) \(L("mm"))").font(.caption).foregroundStyle(.secondary)
                        }.padding(.vertical, 4)
                    }.accessibilityIdentifier("template-\(template.id)")
                    .contextMenu {
                        Button(L("copyLayout")) { var copy = template; copy.id = UUID().uuidString; copy.title = L("copy") + " " + L(template.title); store.save(copy) }
                    }
                }
            }
        }
        .navigationTitle(L("appName"))
        .searchable(text: $search, prompt: L("searchTemplates"))
        .toolbar { Button { newLayout = LabelTemplate(id: UUID().uuidString, title: L("newLayout"), description: "", size: LabelSize(), fields: [], elements: []) } label: { Image(systemName: "plus") }.accessibilityLabel(L("newLayout")) }
        .sheet(item: $newLayout) { template in NavigationStack { LayoutEditor(template: template) } }
    }
}

struct LabelPreview: View {
    let template: LabelTemplate
    let values: LabelValues
    let settings: PrintSettings
    var body: some View {
        Group {
            if let bitmap = try? LabelRenderer.render(template, values: values, settings: settings), let image = bitmap.image {
                Image(uiImage: image).interpolation(.none).resizable().scaledToFit()
                    .frame(maxWidth: 450, maxHeight: 340)
                    .accessibilityLabel(L("labelPreview"))
            } else { ContentUnavailableView(L("invalidTemplate"), systemImage: "exclamationmark.triangle") }
        }
        .padding(8).background(Color.white).clipShape(RoundedRectangle(cornerRadius: 12))
    }
}

struct ComposerView: View {
    @EnvironmentObject private var store: HelperStore
    @EnvironmentObject private var printer: BluetoothPrinter
    let template: LabelTemplate
    var previousValues: LabelValues?
    @State private var values = LabelValues()
    @State private var initialized = false
    @State private var copies = 1
    @State private var edit = false
    @State private var confirmPrint = false
    @State private var error: String?
    @State private var exportURL: URL?
    var current: LabelTemplate { store.templates.first { $0.id == template.id } ?? template }
    var body: some View {
        Form {
            Section { LabelPreview(template: current, values: values, settings: store.state.settings) }
            Section(L("labelFields")) {
                ForEach(current.fields) { field in
                    FieldInput(field: field, values: $values)
                }
            }
            Section {
                Stepper("\(L("copies")): \(copies)", value: $copies, in: 1...99)
                if printer.sending { ProgressView(value: printer.progress).accessibilityLabel(L("sending")) }
                Button { confirmPrint = true } label: { Label(L("print"), systemImage: "printer") }
                    .disabled(!printer.connected || printer.sending).accessibilityIdentifier("printButton")
                if !printer.connected {
                    NavigationLink(L("connectPrinter")) { PrinterView() }
                }
                Text(printer.status).font(.footnote).foregroundStyle(.secondary)
                Button(L("exportPreview")) { export() }
                if let exportURL { ShareLink(item: exportURL) { Label(L("share"), systemImage: "square.and.arrow.up") } }
            }
        }
        .navigationTitle(L(current.title)).navigationBarTitleDisplayMode(.inline)
        .scrollDismissesKeyboard(.interactively)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button(L("editLayout")) { dismissKeyboard(); edit = true }.accessibilityIdentifier("editLayout")
            }
            ToolbarItemGroup(placement: .keyboard) {
                Spacer(); Button(L("done")) { dismissKeyboard() }.accessibilityIdentifier("dismissKeyboard")
            }
        }
        .onAppear {
            if !initialized { values = previousValues ?? LabelValues.initial(current, profile: store.state.profile); initialized = true }
            values.texts["printer.name"] = printer.printerName
            mergeNewFields()
        }
        .onChange(of: current) { _, _ in mergeNewFields() }
        .sheet(isPresented: $edit) { NavigationStack { LayoutEditor(template: current) } }
        .confirmationDialog(L("confirmPrint"), isPresented: $confirmPrint, titleVisibility: .visible) {
            Button("\(L("print")) · \(copies)") { send() }
        } message: { Text(L("printWarning")) }
        .alert(L("error"), isPresented: Binding(get: { error != nil || printer.error != nil }, set: { if !$0 { error = nil; printer.error = nil } })) {
            Button(L("ok")) { error = nil; printer.error = nil }
        } message: { Text(error ?? printer.error ?? "") }
    }
    private func dismissKeyboard() {
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
    }
    private func mergeNewFields() {
        let defaults = LabelValues.initial(current, profile: store.state.profile)
        values.texts.merge(defaults.texts) { existing, _ in existing }
        values.dates.merge(defaults.dates) { existing, _ in existing }
        values.durations.merge(defaults.durations) { existing, _ in existing }
    }
    private func send() {
        do {
            try values.validate(current)
            var snapshot = values
            snapshot.texts["printer.name"] = printer.printerName
            let layout = current, count = copies
            let bitmap = try LabelRenderer.render(layout, values: snapshot, settings: store.state.settings)
            printer.send(bitmap.tspl(settings: store.state.settings, copies: count)) {
                store.record(HistoryEntry(template: layout, values: snapshot, copies: count))
            }
        } catch { self.error = error.localizedDescription }
    }
    private func export() {
        do {
            try values.validate(current)
            let bitmap = try LabelRenderer.render(current, values: values, settings: store.state.settings)
            guard let data = bitmap.image?.pngData() else { throw HelperError.invalidBitmap }
            let url = FileManager.default.temporaryDirectory.appendingPathComponent("label-\(UUID().uuidString).png")
            try data.write(to: url, options: [.atomic, .completeFileProtectionUnlessOpen]); exportURL = url
        } catch { self.error = error.localizedDescription }
    }
}

struct FieldInput: View {
    let field: TemplateField
    @Binding var values: LabelValues
    var body: some View {
        switch field.type {
        case "datetime":
            DatePicker(L(field.label), selection: Binding(get: { values.dates[field.key] ?? Date() }, set: { values.dates[field.key] = $0 }), displayedComponents: field.dateOnly == true ? [.date] : [.date, .hourAndMinute])
        case "duration":
            let options = field.options ?? ["1h", "6h", "12h", "24h", "48h", "7d"]
            Picker(L(field.label), selection: Binding(get: { values.durations[field.key] ?? 1440 }, set: { values.durations[field.key] = $0 })) {
                ForEach(options, id: \.self) { option in
                    if let minutes = LabelValues.minutes(option) { Text(option).tag(minutes) }
                }
            }
        default:
            VStack(alignment: .leading, spacing: 6) {
                Text(L(field.label) + (field.required == true ? " *" : "")).font(.subheadline)
                TextField(L(field.label), text: Binding(get: { values.texts[field.key] ?? "" }, set: { values.texts[field.key] = String($0.prefix(field.maxLength ?? 160)) }), axis: field.multiline == true ? .vertical : .horizontal)
                    .accessibilityIdentifier("field-\(field.key)")
                if let options = field.options, !options.isEmpty {
                    Menu(L("suggestions")) { ForEach(options, id: \.self) { option in Button(option) { values.texts[field.key] = option } } }
                }
            }
        }
    }
}

struct HistoryView: View {
    @EnvironmentObject private var store: HelperStore
    @State private var clear = false
    var body: some View {
        List {
            if store.state.history.isEmpty { ContentUnavailableView(L("historyEmpty"), systemImage: "clock", description: Text(L("historyExplanation"))) }
            ForEach(store.state.history) { entry in
                NavigationLink { ComposerView(template: entry.template, previousValues: entry.values) } label: {
                    VStack(alignment: .leading) {
                        Text(L(entry.template.title)).font(.headline)
                        Text(entry.date, style: .date).font(.caption).foregroundStyle(.secondary)
                        Text(L("sentNotConfirmed")).font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
            .onDelete { indices in store.update { $0.history.remove(atOffsets: indices) } }
        }.navigationTitle(L("history"))
        .toolbar { if !store.state.history.isEmpty { Button(L("clear"), role: .destructive) { clear = true } } }
        .confirmationDialog(L("clearHistory"), isPresented: $clear, titleVisibility: .visible) {
            Button(L("clear"), role: .destructive) { store.update { $0.history = [] } }
        }
    }
}

struct PrinterView: View {
    @EnvironmentObject private var printer: BluetoothPrinter
    var body: some View {
        List {
            Section {
                Text(L("bleOnly")).font(.subheadline)
                Text(printer.status).foregroundStyle(.secondary)
                if printer.sending { ProgressView(value: printer.progress) }
                if printer.connected { Text(printer.printerName); Button(L("disconnect")) { printer.disconnect() }.disabled(printer.sending) }
                Button(printer.scanning ? L("stopScan") : L("scanPrinters")) { if printer.scanning { printer.stopScan() } else { printer.scan() } }
                    .disabled(printer.sending || printer.connecting)
            }
            Section(L("nearby")) {
                ForEach(printer.devices) { device in
                    Button(device.name) { printer.connect(device) }.disabled(printer.connecting || printer.sending)
                }
            }
            Section { Link(L("openSystemSettings"), destination: URL(string: UIApplication.openSettingsURLString)!) }
        }.navigationTitle(L("printer"))
        .onDisappear { printer.stopScan() }
        .alert(L("error"), isPresented: Binding(get: { printer.error != nil }, set: { if !$0 { printer.error = nil } })) {
            Button(L("ok")) { printer.error = nil }
        } message: { Text(printer.error ?? "") }
    }
}

struct SettingsView: View {
    @EnvironmentObject private var store: HelperStore
    @State private var profile = LabelProfile()
    @State private var settings = PrintSettings()
    @State private var loaded = false
    @State private var clear = false
    var body: some View {
        Form {
            Section(L("profile")) {
                TextField(L("organization"), text: $profile.organization).accessibilityIdentifier("organizationField")
                TextField(L("website"), text: $profile.website).textInputAutocapitalization(.never)
                TextField(L("employee"), text: $profile.employee)
            }
            Section(L("labelSettings")) {
                Stepper("\(L("width")): \(settings.width) \(L("mm"))", value: $settings.width, in: 25...72)
                Stepper("\(L("height")): \(settings.height) \(L("mm"))", value: $settings.height, in: 10...200)
                Stepper("\(L("gap")): \(settings.gap.formatted()) \(L("mm"))", value: $settings.gap, in: 0...10, step: 0.5)
                Stepper("\(L("density")): \(settings.density)", value: $settings.density, in: 0...15)
                Stepper("\(L("speed")): \(settings.speed)", value: $settings.speed, in: 2...4)
                Stepper("\(L("shiftX")): \(settings.shiftX.formatted())", value: $settings.shiftX, in: -5...5, step: 0.5)
                Stepper("\(L("shiftY")): \(settings.shiftY.formatted())", value: $settings.shiftY, in: -5...5, step: 0.5)
                Toggle(L("rotate"), isOn: $settings.rotate)
                Button(L("save")) { store.update { $0.profile = profile; $0.settings = settings.normalized } }.accessibilityIdentifier("saveSettings")
            }
            Section {
                Text(L("localDataOnly")).font(.footnote).foregroundStyle(.secondary)
                Link(L("privacyPolicy"), destination: URL(string: "https://wesetup.ru/setup-helper/privacy")!)
                Link(L("support"), destination: URL(string: "mailto:admin@wesetup.ru")!)
                Button(L("deleteLocalData"), role: .destructive) { clear = true }
            }
        }.navigationTitle(L("settings"))
        .onAppear { if !loaded { profile = store.state.profile; settings = store.state.settings; loaded = true } }
        .confirmationDialog(L("deleteLocalDataConfirm"), isPresented: $clear, titleVisibility: .visible) {
            Button(L("deleteLocalData"), role: .destructive) { store.update { $0 = SavedState() }; profile = store.state.profile; settings = store.state.settings }
        }
    }
}
