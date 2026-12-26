// the settings JSON alone: importing lib/data here would pull the whole catalog into client bundles
import settings from "@content/settings.json";

export const waNumber = (phone = settings.whatsapp) => phone.replace(/\D/g, "");

export const waLink = (text: string, phone = settings.whatsapp) =>
  `https://wa.me/${waNumber(phone)}?text=${encodeURIComponent(text)}`;

/** Telegram allows only A-Z a-z 0-9 _ - in a start parameter, up to 64 chars. */
const startParam = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);

/** Deep link into the notification bot: /start n_<slug> */
export const tgNotifyLink = (slug: string) =>
  `https://t.me/${settings.telegramBot.replace(/[^A-Za-z0-9_]/g, "")}?start=${startParam(`n_${slug}`)}`;

/** The bot's newsletter: new books and books back in stock, by genre. */
export const tgNewsLink = () => `https://t.me/${settings.telegramBot.replace(/[^A-Za-z0-9_]/g, "")}?start=news`;

export const tgBotLink = () => `https://t.me/${settings.telegramBot.replace(/[^A-Za-z0-9_]/g, "")}`;
