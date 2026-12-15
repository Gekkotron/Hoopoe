import type { TFunction } from 'i18next';
import type { Category, CategoryKind } from '../api/types';

// Curated 10-color palette shared with Sankey, CategoryDonut, and the
// CategoryColorPicker so a category's color stays visually consistent
// across every view.
export const CATEGORY_FALLBACK_PALETTE = [
  '#7dd3c0', // sage
  '#dc7861', // clay
  '#d4a05a', // gold
  '#7aa8d4', // sky
  '#b08fd4', // lavender
  '#97b87f', // moss
  '#d48ba8', // dusty rose
  '#6cc1bb', // teal
  '#caa97a', // sand
  '#9cb6d4', // steel blue
];

// Resolve a stable display color for a category: uses `c.color` when set,
// otherwise a deterministic palette entry indexed by `c.id`. Stable across
// views because it doesn't depend on sort order — a category that has no
// explicit color will always render the same fallback. Signature widened to
// {id, color} so aggregate rollups (Sankey sub-buckets) can pass their
// own carried id/color without a full Category lookup.
export function resolveCategoryColor(c: { id: number; color: string | null }): string {
  if (c.color) return c.color;
  return CATEGORY_FALLBACK_PALETTE[c.id % CATEGORY_FALLBACK_PALETTE.length]!;
}

// Translated label for a category kind. Looked up from the shared 'common'
// namespace regardless of which namespace the caller's `t` is bound to —
// pass any component's `t` (e.g. from useTranslation('rules')) as long as
// its useTranslation call also declares 'common' so the namespace is
// preloaded and doesn't suspend mid-render.
export function kindLabel(kind: CategoryKind, t: TFunction): string {
  return t(`kind.${kind}`, { ns: 'common' });
}

// Tailwind class set for a small kind badge. Palette is intentionally low
// saturation — the badge is a hint, not the focal point of the row.
export function kindBadgeClass(kind: CategoryKind): string {
  const base = 'inline-flex items-center rounded-full border px-2 py-[1px] text-[10px] font-medium leading-none tracking-wide uppercase';
  const tone: Record<CategoryKind, string> = {
    expense: 'bg-clay-900/25 text-clay-200 border-clay-800/50',
    income: 'bg-sage-900/25 text-sage-200 border-sage-800/50',
    neutral: 'bg-ink-800/60 text-ink-400 border-ink-700/50',
  };
  return `${base} ${tone[kind]}`;
}

// Renders a category name with its parent path when nested:
//   root      -> "Courses"
//   nested    -> "Courses › Alimentation"
//   orphaned  -> "Alimentation"  (parent missing from the local map)
// The '›' glyph is U+203A; the same used in the design mocks.
// Each level carries its emoji when it has one: "🏠 Maison › 💡 Électricité".
// byId is any id lookup: a Map, or { get } over a list when building a Map
// isn't worth it for a single label.
export function formatCategoryPath(
  cat: Category,
  byId: { get(id: number): Category | undefined },
): string {
  if (cat.parentId == null) return categoryLabel(cat);
  const parent = byId.get(cat.parentId);
  return parent ? `${categoryLabel(parent)} › ${categoryLabel(cat)}` : categoryLabel(cat);
}

// A category's own name with its emoji in front, when it has one.
export function categoryLabel(cat: Pick<Category, 'name' | 'emoji'>): string {
  return cat.emoji ? `${cat.emoji} ${cat.name}` : cat.name;
}

// Splits a flat category list into root categories and a lookup of children
// keyed by parent id (children sorted alphabetically). Used by pages that
// render a two-level parent/child grouping (Categories, Budgets).
export function groupCategories(cats: Category[]): {
  roots: Category[];
  childrenByParent: Map<number, Category[]>;
} {
  const roots: Category[] = [];
  const childrenByParent = new Map<number, Category[]>();
  for (const c of cats) {
    if (c.parentId == null) roots.push(c);
    else {
      const list = childrenByParent.get(c.parentId) ?? [];
      list.push(c);
      childrenByParent.set(c.parentId, list);
    }
  }
  for (const list of childrenByParent.values()) {
    list.sort((a, b) => a.name.localeCompare(b.name));
  }
  return { roots, childrenByParent };
}

// Lowercase, accents stripped: "Électricité" -> "electricite".
function fold(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
}

// Folded words of a text, for prefix search (also used by the emoji search).
export function searchWords(s: string): string[] {
  return fold(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

// Picker search: every word typed must start a word of the name, so "ma"
// finds "Maison" and "Matériel" but not "Animaux" or "Supermarché". Case and
// accents are ignored; a blank query matches everything.
export function matchesCategoryQuery(name: string, query: string): boolean {
  const wanted = searchWords(query);
  if (wanted.length === 0) return true;
  const have = searchWords(name);
  return wanted.every((w) => have.some((h) => h.startsWith(w)));
}

export interface CategoryTreeEntry {
  category: Category;
  depth: 0 | 1;
}

// Flat list in display order for a picker: parents alphabetically, each
// followed by its children (alphabetically). A child whose parent is not in
// the list is shown as a top-level entry.
export function buildCategoryTree(cats: Category[]): CategoryTreeEntry[] {
  const ids = new Set(cats.map((c) => c.id));
  const byName = (a: Category, b: Category) => a.name.localeCompare(b.name);
  const roots = cats.filter((c) => c.parentId == null || !ids.has(c.parentId)).sort(byName);
  const children = new Map<number, Category[]>();
  for (const c of cats) {
    if (c.parentId != null && ids.has(c.parentId)) {
      const list = children.get(c.parentId) ?? [];
      list.push(c);
      children.set(c.parentId, list);
    }
  }
  const out: CategoryTreeEntry[] = [];
  for (const root of roots) {
    out.push({ category: root, depth: 0 });
    for (const child of (children.get(root.id) ?? []).sort(byName)) {
      out.push({ category: child, depth: 1 });
    }
  }
  return out;
}

// The tree, keeping only the categories whose own name matches the query
// (see matchesCategoryQuery). Order is unchanged.
export function filterCategoryTree(cats: Category[], query: string): CategoryTreeEntry[] {
  const tree = buildCategoryTree(cats);
  if (!query.trim()) return tree;
  return tree.filter((e) => matchesCategoryQuery(e.category.name, query));
}
