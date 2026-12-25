export type ToastDetail = { msg: string; href?: string; linkText?: string };
export const toast = (detail: ToastDetail) =>
  window.dispatchEvent(new CustomEvent<ToastDetail>("khas:toast", { detail }));
