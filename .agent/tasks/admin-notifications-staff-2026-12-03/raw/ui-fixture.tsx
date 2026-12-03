import React from "react";
import { createRoot } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import messages from "@/i18n/messages/ru.json";
import { StaffAddFlowDialog } from "@/components/staff/staff-dialogs";
import { EmployeeEditButton } from "@/app/root/organizations/[id]/employee-edit-button";

const mode = new URL(location.href).searchParams.get("mode");
window.fetch = async (_url, init) => new Response(JSON.stringify(init?.method === "PUT" ? { ok: true } : {
  user: { name: "Тестовый сотрудник", phone: "+79991234567", contactEmail: "test@example.com", role: "cook", jobPositionId: "position", isActive: true, archivedAt: null },
  positions: [{ id: "position", name: "Повар" }],
}), { status: 200, headers: { "content-type": "application/json" } });
createRoot(document.getElementById("root")!).render(<NextIntlClientProvider locale="ru" messages={messages}>
  <div className="app-shell p-8" data-app-theme="light">
    {mode === "editor" ? <EmployeeEditButton organizationId="fixture" userId="fixture" /> : <StaffAddFlowDialog initialStep={1} categoryKey="management" positions={[]} onCreated={() => {}} onClose={() => {}} open />}
  </div>
</NextIntlClientProvider>);
