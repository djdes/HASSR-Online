import React from "react";
(globalThis as { React?: unknown }).React = React;
import { renderToString } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import ru from "../../../../src/i18n/messages/ru.json";
import { NormsClient } from "../../../../src/components/production-control/norms-client";

const html = renderToString(
  <NextIntlClientProvider locale="ru" messages={ru as never}>
    <NormsClient
      initial={[{ id: "r1", data: { selected: ["fz-52", "sp-4284", "order-29n"], custom: [] }, sortOrder: 0, updatedAt: new Date().toISOString() }]}
      journals={[{ code: "hygiene", name: "Гигиенический журнал" }, { code: "med_books", name: "Медицинские книжки" }, { code: "general_cleaning", name: "Генеральные уборки" }]}
    />
  </NextIntlClientProvider>,
);
const groups = [...html.matchAll(/aria-expanded="(true|false)"[\s\S]*?font-semibold[^>]*>([^<]*)<\/span><span[^>]*>([^<]*)<\/span>/g)].map((m) => `${m[1] === "true" ? "▼" : "▶"} ${m[2]} — ${m[3]}`);
console.log("groups", groups.length);
for (const g of groups) console.log(" ", g);
console.log("journal links", [...html.matchAll(/href="(\/journals\/[a-z_]+)"/g)].map((m) => m[1]));
console.log("notes shown", (html.match(/text-\[12\.5px\] leading-\[1\.45\] text-\[#6f7282\]/g) ?? []).length);
console.log("search field", html.includes("data-search-field"), "switch", html.includes('data-slot="switch"'));
console.log("checkboxes", (html.match(/role="checkbox"/g) ?? []).length);
console.log("checked", (html.match(/aria-checked="true"/g) ?? []).length);
