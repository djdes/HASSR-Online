import React from "react";
(globalThis as { React?: unknown }).React = React;
import { renderToString } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import ru from "../../../../src/i18n/messages/ru.json";
import { NormsClient } from "../../../../src/components/production-control/norms-client";

const html = renderToString(
  <NextIntlClientProvider locale="ru" messages={ru as never}>
    <NormsClient initial={[{ id: "r1", data: { selected: ["fz-52", "sp-4284"], custom: [] }, sortOrder: 0, updatedAt: new Date().toISOString() }]} />
  </NextIntlClientProvider>,
);
const headings = [...html.matchAll(/<h4[^>]*>([^<]*)<\/h4>/g)].map((m) => m[1]);
console.log("headings", headings.length, headings);
console.log("checkboxes", (html.match(/role="checkbox"/g) ?? []).length);
console.log("checked", (html.match(/aria-checked="true"/g) ?? []).length);
