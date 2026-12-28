import { BadRequestException } from "@nestjs/common";
export const fail = (message: string): never => {
  throw new BadRequestException(message);
};
export function text(x: any, name: string, min = 1, max = 200): string {
  if (typeof x !== "string" || x.trim().length < min || x.trim().length > max)
    fail("Проверете: " + name);
  return x.trim();
}
export function integer(x: any, name: string, min = 0, max = 1000000): number {
  if (!Number.isInteger(x) || x < min || x > max) fail("Невалидно: " + name);
  return x;
}
export function amount(x: any, name = "износ", positive = false): number {
  if (
    typeof x !== "number" ||
    !Number.isFinite(x) ||
    x < (positive ? 0.01 : 0) ||
    x > 99999999 ||
    Math.abs(x * 100 - Math.round(x * 100)) > 0.00001
  )
    fail("Невалиден " + name);
  return x;
}
export const round = (n: number) => Math.round(n * 100) / 100;
export const CITIES: Record<string, [string | null, number]> = {
  Скопје: ["1000", 150],
  Битола: ["7000", 200],
  Охрид: ["6000", 200],
  Тетово: ["1200", 200],
  Куманово: ["1300", 200],
  Прилеп: ["7500", 200],
  Штип: ["2000", 200],
  Велес: ["1400", 200],
  Струмица: ["2400", 200],
  "Друго место во Северна Македонија": [null, 200],
};
export function contact(d: any) {
  if (!d || typeof d !== "object") fail("Недостасуваат контакт и адреса.");
  const out = {
    name: text(d.name, "име", 2, 120),
    phone: text(d.phone, "телефон", 8, 25).replace(/[\s-]/g, ""),
    email: typeof d.email === "string" ? d.email.trim().toLowerCase() : "",
    city: text(d.city, "град"),
    street: text(d.street, "улица и број", 3, 150),
    postal: text(d.postal, "поштенски број", 4, 4),
    locality: typeof d.locality === "string" ? d.locality.trim() : "",
  };
  if (!/^(?:\+389|0)[2-7]\d{7}$/.test(out.phone))
    fail("Невалиден македонски телефон.");
  if (
    !CITIES[out.city] ||
    !/^\d{4}$/.test(out.postal) ||
    (CITIES[out.city][0] && out.postal !== CITIES[out.city][0])
  )
    fail("Проверете град и поштенски број.");
  if (!CITIES[out.city][0]) text(out.locality, "место за достава", 2, 100);
  if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email))
    fail("Невалидна е-пошта.");
  return out;
}
