/**
 * Автопривязка общего планшета при входе по почте (владелец, 2026-12-17:
 * «вход по почте или QR на выбор, с автопривязкой общего планшета к объекту
 * при вводе почты»).
 *
 * Вход по почте в приложении ведёт в `/mini/tablet-setup`. Обычно там в
 * конце вопрос руководителю: «Сделать этот планшет общим?» — телефон
 * руководителя общим делать нельзя. С автопривязкой вопроса нет: после
 * выбора организации и объектов планшет привязывается сам.
 *
 * Привязываем сами, когда устройство точно планшет кухни:
 *  - вход с экрана самого планшета (`kiosk`), на устройстве кука планшета, а
 *    привязки нет — устройство уже было общим планшетом;
 *  - вход с первого экрана приложения (или с экрана планшета без куки — туда
 *    можно прийти и с телефона, «Домой» на панели «Помощника СЕТАП») на
 *    большом экране (меньшая сторона ≥ 600 px — граница планшета у Android),
 *    если на этом устройстве не отвечали «Нет, это мой телефон».
 * На телефоне — прежний вопрос.
 */

/** «Нет, это мой телефон» — больше не предлагать планшет на этом устройстве (localStorage). */
export const TABLET_SETUP_SKIP_KEY = "wesetup.tablet-setup.skip";

/** Параметр адреса `/mini/tablet-setup`: привязать без вопроса. */
export const TABLET_AUTO_PARAM = "auto";

/** Меньшая сторона экрана, с которой устройство считаем планшетом (CSS px = dp). */
export const TABLET_MIN_SIDE = 600;

export type TabletAutoBindInput = {
  /** Откуда вход: экран входа приложения или экран общего планшета без привязки. */
  context: "login" | "kiosk";
  /** На устройстве кука общего планшета (сервер видит её на экране планшета). */
  hadDevice: boolean;
  /** Меньшая сторона экрана в CSS-пикселях. */
  minScreenSide: number;
  /** На устройстве отвечали «это мой телефон». */
  skipped: boolean;
};

export function tabletAutoBind(input: TabletAutoBindInput): boolean {
  if (input.context === "kiosk" && input.hadDevice) return true;
  if (input.skipped) return false;
  return Number.isFinite(input.minScreenSide) && input.minScreenSide >= TABLET_MIN_SIDE;
}

/** Адрес шагов после входа: `then` — куда дальше, `auto` — привязать планшет без вопроса. */
export function tabletSetupHref(then: string, auto: boolean): string {
  const query = `then=${encodeURIComponent(then)}`;
  return `/mini/tablet-setup?${query}${auto ? `&${TABLET_AUTO_PARAM}=1` : ""}`;
}
