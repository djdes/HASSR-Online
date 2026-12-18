import { getRequestConfig } from "next-intl/server";
import { getSiteLocale } from "./site-locale-server";
import { loadMessages } from "./messages";
import { DEFAULT_INTL_TIME_ZONE } from "./time-zone";

export default getRequestConfig(async () => {
  const locale = await getSiteLocale();
  return { locale, timeZone: DEFAULT_INTL_TIME_ZONE, messages: await loadMessages(locale) };
});
