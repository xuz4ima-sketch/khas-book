/** Yandex.Metrika goals. Does nothing until a counter id is set in content/settings.json. */
type Ym = (id: number, method: string, ...args: unknown[]) => void;

export function goal(name: string, params?: Record<string, unknown>) {
  if (typeof window === "undefined") return;
  const w = window as unknown as { ym?: Ym; __ymId?: number };
  if (w.ym && w.__ymId) w.ym(w.__ymId, "reachGoal", name, params);
}
