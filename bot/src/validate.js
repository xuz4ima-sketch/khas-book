/**
 * Everything the admin panel sends is checked here before it is committed: types, lengths, known values,
 * file paths and file contents. A broken or hostile request can neither break the site build nor put
 * an unexpected file into the repository.
 */
import { clean } from "../../src/lib/order.ts";
import { SLUG_RE, UserError, base64ToBytes } from "./util.js";

const TAGS = ["new", "hit", "recommended"];
const GRADES = ["like-new", "good", "fair"];
const TONES = ["blue", "ink", "paper", "gold"];

const fail = (msg) => { throw new UserError(msg); };
const text = (v, max, name, { required = false, multiline = false } = {}) => {
  const s = clean(typeof v === "string" ? v : v == null ? "" : String(v), max);
  const out = multiline ? s : s.replace(/\s*\n\s*/g, " ");
  if (required && !out) fail(`Заполните поле «${name}»`);
  return out;
};
const int = (v, min, max, name, nullable = true) => {
  if ((v === null || v === "" || v === undefined) && nullable) return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) fail(`«${name}»: целое число от ${min} до ${max}`);
  return n;
};
const slugOf = (v, name = "Адрес страницы") => {
  if (typeof v !== "string" || !SLUG_RE.test(v)) fail(`«${name}»: только латиница, цифры и дефис`);
  return v;
};

export function validateBook(b, genres) {
  if (!b || typeof b !== "object") fail("Пустая карточка книги");
  const genreSlugs = new Set(genres.map((g) => g.slug));
  const genre = typeof b.genre === "string" ? b.genre : "";
  if (!genreSlugs.has(genre)) fail("Выберите жанр из списка");
  const condition = b.condition === "used" ? "used" : "new";
  const photos = Array.isArray(b.photos) ? b.photos : [];
  if (photos.length > 8) fail("Не больше 8 фото экземпляра");
  for (const p of photos) if (typeof p !== "string" || !/^photos\/[a-z0-9-]{1,90}\.(webp|jpg)$/.test(p)) fail("Неверный путь фото");
  let library = null;
  if (b.library && typeof b.library === "object") {
    const read = b.library.read == null || b.library.read === "" ? null : slugOf(b.library.read, "Читать в библиотеке");
    const listen = b.library.listen == null || b.library.listen === "" ? null : slugOf(b.library.listen, "Слушать в библиотеке");
    library = read || listen ? { read, listen } : null;
  }
  const out = {
    slug: slugOf(b.slug),
    title: text(b.title, 200, "Название", { required: true }),
    subtitle: text(b.subtitle, 300, "Подзаголовок"),
    author: text(b.author, 200, "Автор"),
    publisher: text(b.publisher, 120, "Издательство"),
    year: int(b.year, 600, 2100, "Год"),
    pages: int(b.pages, 1, 20000, "Страниц"),
    binding: text(b.binding, 60, "Переплёт"),
    format: text(b.format, 60, "Формат"),
    price: int(b.price, 0, 1_000_000, "Цена"),
    oldPrice: int(b.oldPrice, 0, 1_000_000, "Старая цена"),
    stock: int(b.stock, 0, 100_000, "В наличии", false),
    condition,
    conditionGrade: condition === "used" && GRADES.includes(b.conditionGrade) ? b.conditionGrade : null,
    conditionNote: condition === "used" ? text(b.conditionNote, 300, "Заметка о состоянии") : "",
    rare: b.rare === true,
    genre,
    tags: [...new Set((Array.isArray(b.tags) ? b.tags : []).filter((t) => TAGS.includes(t)))],
    excerpt: text(b.excerpt, 300, "Коротко"),
    description: text(b.description, 8000, "Описание", { multiline: true }),
    photos,
    library,
  };
  if (b.hidden === true) out.hidden = true;
  if (out.oldPrice != null && out.price != null && out.oldPrice <= out.price) out.oldPrice = null;
  return out;
}

export function validateGenres(list, books) {
  if (!Array.isArray(list) || !list.length || list.length > 60) fail("Нужен хотя бы один жанр, не больше 60");
  const seen = new Set();
  const out = list.map((g) => {
    const slug = slugOf(g?.slug, "Адрес жанра");
    if (seen.has(slug)) fail(`Жанр «${slug}» повторяется`);
    seen.add(slug);
    return { slug, title: text(g?.title, 60, "Название жанра", { required: true }) };
  });
  const used = [...new Set(books.map((b) => b.genre))].filter((s) => !seen.has(s));
  if (used.length) fail(`Нельзя удалить жанр, в нём есть книги: ${used.join(", ")}`);
  return out;
}

export function validateLibrary(list, genres) {
  if (!Array.isArray(list) || list.length > 500) fail("Неверный список библиотеки");
  const genreSlugs = new Set(genres.map((g) => g.slug));
  const seen = new Set();
  return list.map((it) => {
    const slug = slugOf(it?.slug);
    if (seen.has(slug)) fail(`«${slug}» повторяется`);
    seen.add(slug);
    const type = it.type === "audio" ? "audio" : "pdf";
    if (!genreSlugs.has(it.genre)) fail(`«${it.title}»: выберите жанр`);
    const base = {
      slug, type,
      title: text(it.title, 200, "Название", { required: true }),
      author: text(it.author, 200, "Автор"),
      genre: it.genre,
    };
    const tone = TONES.includes(it.tone) ? it.tone : "blue";
    if (type === "pdf") {
      if (typeof it.file !== "string" || !/^library\/[a-z0-9-]{1,90}\.pdf$/.test(it.file)) fail(`«${base.title}»: загрузите PDF`);
      return { ...base, pages: int(it.pages, 1, 20000, "Страниц"), file: it.file, tone };
    }
    const chapters = Array.isArray(it.chapters) ? it.chapters : [];
    if (!chapters.length || chapters.length > 200) fail(`«${base.title}»: добавьте главы`);
    return {
      ...base,
      reader: text(it.reader, 120, "Чтец"),
      tone,
      chapters: chapters.map((c) => {
        if (typeof c?.file !== "string" || !/^library\/audio\/[a-z0-9-]{1,90}\.(mp3|m4a)$/.test(c.file)) fail(`«${base.title}»: неверный файл главы`);
        return { title: text(c.title, 120, "Название главы", { required: true }), file: c.file, duration: int(c.duration, 0, 86_400, "Длительность", false) };
      }),
    };
  });
}

export function validateHome(h, current, books) {
  if (!h || typeof h !== "object") fail("Пустая витрина");
  const slugs = new Set(books.map((b) => b.slug));
  const pick = (v, name) => {
    if (typeof v !== "string" || !slugs.has(v)) fail(`«${name}»: выберите книгу из каталога`);
    return v;
  };
  const shelves = Array.isArray(h.shelves) ? h.shelves : current.shelves ?? [];
  return {
    ...current,
    bookOfWeek: pick(h.bookOfWeek, "Выбор магазина"),
    bookOfWeekNote: text(h.bookOfWeekNote, 400, "Текст к выбору магазина"),
    showcase: { rare: pick(h.showcase?.rare, "Редкая"), hit: pick(h.showcase?.hit, "Хит"), new: pick(h.showcase?.new, "Новинка") },
    shelves: shelves.slice(0, 10).map((s) => ({
      title: text(s?.title, 60, "Название полки", { required: true }),
      tag: TAGS.includes(s?.tag) ? s.tag : fail("Неверная метка полки"),
      // a path of this site only: «//other.site» would be a link to another site
      href: typeof s?.href === "string" && /^\/(?![/\\])[\w/?=&.-]{0,100}$/.test(s.href) && !s.href.includes("//") ? s.href : fail("Неверная ссылка полки"),
    })),
  };
}

export function validateSettings(s, current) {
  if (!s || typeof s !== "object") fail("Пустые настройки");
  const wa = String(s.whatsapp ?? "").replace(/\D/g, "");
  if (wa.length < 10 || wa.length > 15) fail("WhatsApp: номер из 10–15 цифр");
  const url = (v, name, re) => {
    const x = text(v, 200, name);
    if (x && !re.test(x)) fail(`«${name}»: неверный адрес`);
    return x;
  };
  const deliveries = Array.isArray(s.deliveries) ? s.deliveries : [];
  if (!deliveries.some((d) => d?.enabled !== false)) fail("Включите хотя бы один способ доставки");
  const known = new Map((current.deliveries ?? []).map((d) => [d.id, d]));
  return {
    ...current,
    storeName: text(s.storeName ?? current.storeName, 60, "Название", { required: true }),
    tagline: text(s.tagline ?? current.tagline, 120, "Подпись"),
    whatsapp: wa,
    telegramChannel: url(s.telegramChannel, "Telegram-канал", /^https:\/\/t\.me\/[\w+]{3,64}$/),
    telegramBot: text(s.telegramBot, 64, "Бот").replace(/^@/, "").replace(/[^\w]/g, ""),
    email: url(s.email, "Почта", /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i),
    operator: text(s.operator, 300, "Оператор данных"),
    metrikaId: String(s.metrikaId ?? "").replace(/\D/g, "").slice(0, 12),
    // the technical fields (site address, bot API, captcha key) are not edited from the panel
    deliveries: deliveries.slice(0, 20).map((d) => {
      const id = typeof d?.id === "string" && /^[a-z0-9-]{1,30}$/.test(d.id) ? d.id : fail("Неверный способ доставки");
      const base = known.get(id) ?? {};
      return {
        id,
        label: text(d.label ?? base.label, 60, "Название доставки", { required: true }),
        address: text(d.address ?? base.address, 80, "Поле адреса"),
        placeholder: text(d.placeholder ?? base.placeholder, 120, "Пример адреса"),
        enabled: d.enabled !== false,
      };
    }),
  };
}

/* ── uploaded files: the path decides the kind, the first bytes must match it ── */

const KINDS = [
  { re: /^covers\/[a-z0-9-]{1,80}\.webp$/, magic: "webp", max: 1_500_000 },
  { re: /^covers\/sm\/[a-z0-9-]{1,80}\.webp$/, magic: "webp", max: 800_000 },
  { re: /^covers\/tg\/[a-z0-9-]{1,80}\.jpg$/, magic: "jpg", max: 1_500_000 },
  { re: /^photos\/[a-z0-9-]{1,90}\.webp$/, magic: "webp", max: 3_000_000 },
  { re: /^photos\/[a-z0-9-]{1,90}\.jpg$/, magic: "jpg", max: 3_000_000 },
  { re: /^library\/[a-z0-9-]{1,90}\.pdf$/, magic: "pdf", max: 20_000_000 },
  { re: /^library\/audio\/[a-z0-9-]{1,90}\.mp3$/, magic: "mp3", max: 20_000_000 },
  { re: /^library\/audio\/[a-z0-9-]{1,90}\.m4a$/, magic: "m4a", max: 20_000_000 },
];
export const MAX_UPLOAD_TOTAL = 24_000_000;

function magicOk(kind, b) {
  const s = (from, to) => String.fromCharCode(...b.subarray(from, to));
  if (kind === "webp") return s(0, 4) === "RIFF" && s(8, 12) === "WEBP";
  if (kind === "jpg") return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  if (kind === "pdf") return s(0, 5) === "%PDF-";
  if (kind === "mp3") return s(0, 3) === "ID3" || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0);
  if (kind === "m4a") return s(4, 8) === "ftyp";
  return false;
}

/** [{ path, base64 }] → commit files under public/. */
export function validateUploads(list) {
  if (list == null) return [];
  if (!Array.isArray(list) || list.length > 40) fail("Слишком много файлов за раз");
  let total = 0;
  return list.map((u) => {
    const path = typeof u?.path === "string" ? u.path : "";
    const kind = KINDS.find((k) => k.re.test(path));
    if (!kind) fail(`Такой файл загрузить нельзя: ${path.slice(0, 80)}`);
    if (typeof u.base64 !== "string" || !/^[A-Za-z0-9+/]+=*$/.test(u.base64)) fail("Файл повреждён");
    const size = Math.floor((u.base64.length * 3) / 4);
    total += size;
    if (size > kind.max) fail(`Файл ${path} больше ${Math.round(kind.max / 1_000_000)} МБ`);
    if (total > MAX_UPLOAD_TOTAL) fail("За один раз можно загрузить до 24 МБ");
    if (!magicOk(kind.magic, base64ToBytes(u.base64.slice(0, 64)))) fail(`Файл ${path} не похож на ${kind.magic.toUpperCase()}`);
    return { path: `public/${path}`, base64: u.base64 };
  });
}
