import type { ClientOrderStatus } from "./core";

/** Цвет плашки статуса заказа — кабинет и панель. */
export const ORDER_STATUS_TONE: Record<ClientOrderStatus, string> = {
  quote: "bg-[#fff7e6] text-[#a35f00]",
  awaiting: "bg-[#eef1ff] text-[#3848c7]",
  paid: "bg-[#e9f9ef] text-[#137a3d]",
  done: "bg-[#f1f2f6] text-[#3c4053]",
  cancelled: "bg-[#f6f6f9] text-[#9b9fb3]",
  refunded: "bg-[#fff0f0] text-[#b42318]",
};
