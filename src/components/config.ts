/** One seed for the whole site, so the landing page and the mission room show the same company. */
export const SEED = 2026;
export const usd = (n: number) => `$${n.toLocaleString("en-US")}`;
export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");
