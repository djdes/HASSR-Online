import SwiftUI

struct LayoutEditor: View {
    @EnvironmentObject private var store: HelperStore
    @Environment(\.dismiss) private var dismiss
    @State private var draft: LabelTemplate
    @State private var undo: [LabelTemplate] = []
    @State private var applyingUndo = false
    @State private var selected: Int?
    @State private var discard = false
    @State private var reset = false
    @State private var dragOrigin: CGPoint?
    private let original: LabelTemplate

    init(template: LabelTemplate) { original = template; _draft = State(initialValue: template) }
    private var settings: PrintSettings {
        var s = store.state.settings; s.width = Int(draft.size.width); s.height = Int(draft.size.height); return s
    }
    var body: some View {
        Form {
            Section {
                GeometryReader { geometry in
                    let factor = geometry.size.width / draft.size.width
                    ZStack(alignment: .topLeading) {
                        LabelPreview(template: draft, values: LabelValues.initial(draft, profile: store.state.profile), settings: settings)
                            .padding(-8).frame(width: geometry.size.width, height: geometry.size.height)
                        ForEach(draft.elements.indices, id: \.self) { index in
                            let e = draft.elements[index]
                            if ["text", "image", "rect"].contains(e.type) {
                                Rectangle().fill(Color.clear).contentShape(Rectangle())
                                    .overlay { if selected == index { Rectangle().stroke(Color.accentColor, lineWidth: 2) } }
                                    .frame(width: max(12, (e.w ?? 5) * factor), height: max(12, (e.h ?? 5) * factor))
                                    .offset(x: (e.x ?? 0) * factor, y: (e.y ?? 0) * factor)
                                    .onTapGesture { selected = index }
                                    .gesture(DragGesture().onChanged { gesture in
                                        if dragOrigin == nil { dragOrigin = CGPoint(x: e.x ?? 0, y: e.y ?? 0); selected = index }
                                        guard let origin = dragOrigin else { return }
                                        draft.elements[index].x = min(max(0, draft.size.width - (e.w ?? 1)), max(0, origin.x + gesture.translation.width / factor))
                                        draft.elements[index].y = min(max(0, draft.size.height - (e.h ?? 1)), max(0, origin.y + gesture.translation.height / factor))
                                    }.onEnded { _ in dragOrigin = nil })
                                    .accessibilityLabel(L("moveElement"))
                            }
                        }
                    }
                }.aspectRatio(draft.size.width / draft.size.height, contentMode: .fit)
                Text(L("editorHint")).font(.caption).foregroundStyle(.secondary)
            }
            Section(L("layout")) {
                TextField(L("title"), text: $draft.title).accessibilityIdentifier("layoutTitle")
                Stepper("\(L("width")): \(Int(draft.size.width)) \(L("mm"))", value: $draft.size.width, in: 25...72)
                Stepper("\(L("height")): \(Int(draft.size.height)) \(L("mm"))", value: $draft.size.height, in: 10...200)
                Button(L("undo")) { guard let previous = undo.popLast() else { return }; applyingUndo = true; draft = previous }.disabled(undo.isEmpty)
            }
            Section(L("elements")) {
                Picker(L("element"), selection: $selected) {
                    Text(L("chooseElement")).tag(Optional<Int>.none)
                    ForEach(draft.elements.indices, id: \.self) { index in Text("\(index + 1). \(L(draft.elements[index].type))").tag(Optional(index)) }
                }
                if let index = selected, draft.elements.indices.contains(index) {
                    ElementInspector(element: $draft.elements[index], size: draft.size)
                    Button(L("duplicateElement")) { guard draft.elements.count < 100 else { return }; draft.elements.append(draft.elements[index]); selected = draft.elements.count - 1 }
                    Button(L("deleteElement"), role: .destructive) { draft.elements.remove(at: index); selected = nil }
                }
                Menu(L("addElement")) {
                    ForEach(["text", "line", "rect"], id: \.self) { type in
                        Button(L(type)) {
                            guard draft.elements.count < 100 else { return }
                            var e = LabelElement(type: type)
                            e.x = 2; e.y = 10; e.w = 40; e.h = 8; e.x2 = 42; e.y2 = 10
                            e.text = L("newText"); e.size = 3; e.thickness = 0.3
                            draft.elements.append(e); selected = draft.elements.count - 1
                        }
                    }
                }
            }
            Section(L("labelFields")) {
                ForEach(draft.fields.indices, id: \.self) { index in
                    VStack(alignment: .leading) {
                        TextField(L("fieldLabel"), text: $draft.fields[index].label)
                        Text(draft.fields[index].key).font(.caption).foregroundStyle(.secondary)
                        Picker(L("fieldType"), selection: $draft.fields[index].type) {
                            ForEach(["text", "datetime", "duration"], id: \.self) { Text(L($0)).tag($0) }
                        }
                        Toggle(L("required"), isOn: Binding(get: { draft.fields[index].required ?? false }, set: { draft.fields[index].required = $0 }))
                        Button(L("insertField")) {
                            guard draft.elements.count < 100 else { return }
                            var e = LabelElement(type: "text"); e.x = 2; e.y = 10; e.w = 50; e.h = 6; e.size = 3
                            e.text = "{{\(draft.fields[index].key)}}"; draft.elements.append(e); selected = draft.elements.count - 1
                        }
                        Button(L("deleteField"), role: .destructive) { draft.fields.remove(at: index) }
                    }
                }
                Button(L("addField")) {
                    guard draft.fields.count < 30 else { return }
                    draft.fields.append(TemplateField(key: "field_" + UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(12), label: L("newField"), type: "text"))
                }
            }
            Section {
                Button(L("saveCopy")) { var copy = draft; copy.id = UUID().uuidString; copy.title = L("copy") + " " + draft.title; store.save(copy) }
                if store.builtins.contains(where: { $0.id == draft.id }) {
                    Button(L("restoreBuiltin"), role: .destructive) { reset = true }
                } else {
                    Button(L("deleteLayout"), role: .destructive) { reset = true }
                }
            }
        }
        .navigationTitle(L("editLayout")).navigationBarTitleDisplayMode(.inline)
        .sensoryFeedback(.selection, trigger: selected)
        .interactiveDismissDisabled(draft != original)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button(L("cancel")) { if draft != original { discard = true } else { dismiss() } } }
            ToolbarItem(placement: .confirmationAction) { Button(L("save")) { store.error = nil; store.save(draft); if store.error == nil { dismiss() } }.accessibilityIdentifier("saveLayout") }
        }
        .onChange(of: draft) { previous, _ in
            if applyingUndo { applyingUndo = false }
            else { undo.append(previous); if undo.count > 30 { undo.removeFirst() } }
        }
        .confirmationDialog(L("discardChanges"), isPresented: $discard, titleVisibility: .visible) {
            Button(L("discard"), role: .destructive) { dismiss() }
        }
        .confirmationDialog(L("resetLayoutConfirm"), isPresented: $reset, titleVisibility: .visible) {
            Button(L("confirm"), role: .destructive) { store.reset(draft.id); if store.error == nil { dismiss() } }
        }
    }
}

private struct ElementInspector: View {
    @Binding var element: LabelElement
    let size: LabelSize
    private func number(_ key: WritableKeyPath<LabelElement, Double?>, fallback: Double) -> Binding<Double> {
        Binding(get: { element[keyPath: key] ?? fallback }, set: { element[keyPath: key] = $0 })
    }
    private func boolean(_ key: WritableKeyPath<LabelElement, Bool?>) -> Binding<Bool> {
        Binding(get: { element[keyPath: key] ?? false }, set: { element[keyPath: key] = $0 })
    }
    var body: some View {
        if ["text", "image"].contains(element.type) {
            TextField(L("text"), text: Binding(get: { element.type == "image" ? element.fallbackText ?? "" : element.text ?? "" }, set: { if element.type == "image" { element.fallbackText = $0 } else { element.text = $0 } }), axis: .vertical)
            Stepper("\(L("fontSize")): \((element.size ?? 3).formatted())", value: number(\.size, fallback: 3), in: 1...12, step: 0.5)
            Toggle(L("bold"), isOn: boolean(\.bold))
            Toggle(L("inverted"), isOn: boolean(\.invert))
            Picker(L("alignment"), selection: Binding(get: { element.align ?? "left" }, set: { element.align = $0 })) {
                ForEach(["left", "center", "right"], id: \.self) { Text(L($0)).tag($0) }
            }
        }
        if !["frame", "ticks"].contains(element.type) {
            Stepper("X: \((element.x ?? 0).formatted())", value: number(\.x, fallback: 0), in: 0...size.width, step: 0.5)
            Stepper("Y: \((element.y ?? 0).formatted())", value: number(\.y, fallback: 0), in: 0...size.height, step: 0.5)
            if element.type == "line" {
                Stepper("X₂: \((element.x2 ?? 40).formatted())", value: number(\.x2, fallback: 40), in: 0...size.width, step: 0.5)
                Stepper("Y₂: \((element.y2 ?? 10).formatted())", value: number(\.y2, fallback: 10), in: 0...size.height, step: 0.5)
            } else {
                Stepper("\(L("width")): \((element.w ?? 40).formatted())", value: number(\.w, fallback: 40), in: 1...size.width, step: 0.5)
                Stepper("\(L("height")): \((element.h ?? 8).formatted())", value: number(\.h, fallback: 8), in: 1...size.height, step: 0.5)
            }
        }
        if ["line", "rect", "frame"].contains(element.type) {
            Stepper("\(L("thickness")): \((element.thickness ?? 0.3).formatted())", value: number(\.thickness, fallback: 0.3), in: 0.1...2, step: 0.1)
        }
        if element.type == "rect" { Toggle(L("filled"), isOn: boolean(\.fill)) }
    }
}
