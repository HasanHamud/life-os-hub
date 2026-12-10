import { startOfDay } from "date-fns";
import type { ProjectCategory } from "./types";

export const PROJECT_COLORS = [
  "#d4a574", "#90b890", "#90b8c8", "#c890b8", "#c8a890", "#a8c888",
  "#6E9A9B", "#C4A35A", "#C47A5A", "#8A9A62",
] as const;

export const PROJECT_ICON_NAMES = [
  "FolderKanban", "Briefcase", "Laptop", "Rocket", "Code2", "Palette",
  "Megaphone", "Bug", "PenLine", "Camera", "Globe", "House",
  "GraduationCap", "HeartPulse", "ShoppingBag", "Plane",
] as const;

export const DEFAULT_PROJECT_ICON = "FolderKanban";

export const CATEGORY_MARKS: Record<string, { icon: string; color: string }> = {
  Work: { icon: "Briefcase", color: "#d4a574" },
  Freelance: { icon: "Laptop", color: "#90b8c8" },
  Personal: { icon: "House", color: "#c890b8" },
  Studies: { icon: "BookOpen", color: "#90b890" },
  University: { icon: "GraduationCap", color: "#a8c888" },
};

export const CUSTOM_CATEGORY_MARK = { icon: "Tag", color: "#c8a890" };

export function categoryMark(category?: string) {
  if (category && CATEGORY_MARKS[category]) return CATEGORY_MARKS[category];
  return CUSTOM_CATEGORY_MARK;
}

export function projectCategoryFor(name: string): ProjectCategory {
  const mark = CATEGORY_MARKS[name] ?? CUSTOM_CATEGORY_MARK;
  const category: ProjectCategory = { name, icon: mark.icon, color: mark.color };
  if (name.toLowerCase() === "work") category.managed = true;
  return category;
}

export function seedProjectCategories(usedNames: string[]): ProjectCategory[] {
  const categories: ProjectCategory[] = [{ ...projectCategoryFor("Work"), managed: true }];
  const seen = new Set(["work"]);
  for (const raw of usedNames) {
    const name = raw.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const category = projectCategoryFor(name);
    if (category.managed) delete category.managed;
    categories.push(category);
  }
  return categories;
}

export function normalizeProjectCategories(value: unknown): ProjectCategory[] | null {
  if (!Array.isArray(value)) return null;
  const seen = new Set<string>();
  const categories: ProjectCategory[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const record = item as { name?: unknown; icon?: unknown; color?: unknown; managed?: unknown };
    const name = typeof record.name === "string" ? record.name.trim() : "";
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const fallback = projectCategoryFor(name);
    const icon = typeof record.icon === "string" && record.icon.trim() ? record.icon.trim() : fallback.icon;
    const color = typeof record.color === "string" && record.color.trim() ? record.color.trim() : fallback.color;
    categories.push({ name, icon, color, ...(record.managed === true ? { managed: true } : {}) });
  }
  return categories;
}

export function toDateInput(ts?: number) {
  if (!ts) return "";
  const date = new Date(ts);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function fromDateInput(value: string): number | null {
  if (!value) return null;
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return null;
  const date = new Date(year, month - 1, day);
  return Number.isNaN(date.getTime()) ? null : date.getTime();
}

export function targetIsPast(ts?: number) {
  if (!ts) return false;
  return startOfDay(ts).getTime() < startOfDay(new Date()).getTime();
}
