import { describe, it, expect } from 'vitest';
import {
  formatCategoryPath,
  categoryLabel,
  matchesCategoryQuery,
  buildCategoryTree,
  filterCategoryTree,
} from '../categories';
import type { Category } from '../../api/types';

function cat(id: number, name: string, parentId: number | null = null): Category {
  return { id, name, kind: 'expense', color: null, parentId, isDefault: false, isInternalTransfer: false };
}

describe('formatCategoryPath', () => {
  const parent = cat(1, 'Courses');
  const child = cat(2, 'Alimentation', 1);
  const byId = new Map<number, Category>([[1, parent], [2, child]]);

  it('returns the plain name for a top-level category', () => {
    expect(formatCategoryPath(parent, byId)).toBe('Courses');
  });

  it("joins parent name and leaf name with '›'", () => {
    expect(formatCategoryPath(child, byId)).toBe('Courses › Alimentation');
  });

  it('falls back to the plain name when the parent is missing from the map', () => {
    const orphanMap = new Map<number, Category>([[2, child]]);
    expect(formatCategoryPath(child, orphanMap)).toBe('Alimentation');
  });
});

describe('categories with an emoji', () => {
  const maison: Category = { ...cat(1, 'Maison'), emoji: '🏠' };
  const elec: Category = { ...cat(2, 'Électricité', 1), emoji: '💡' };
  const plain = cat(3, 'Assurance', 1);
  const byId = new Map<number, Category>([[1, maison], [2, elec], [3, plain]]);

  it('categoryLabel puts the emoji before the name', () => {
    expect(categoryLabel(maison)).toBe('🏠 Maison');
    expect(categoryLabel(plain)).toBe('Assurance');
    expect(categoryLabel({ ...plain, emoji: null })).toBe('Assurance');
  });

  it('formatCategoryPath shows each level with its emoji', () => {
    expect(formatCategoryPath(elec, byId)).toBe('🏠 Maison › 💡 Électricité');
    expect(formatCategoryPath(plain, byId)).toBe('🏠 Maison › Assurance');
  });
});

describe('matchesCategoryQuery', () => {
  it('matches the start of a word, ignoring case and accents', () => {
    expect(matchesCategoryQuery('Maison', 'ma')).toBe(true);
    expect(matchesCategoryQuery('Maison', 'MA')).toBe(true);
    expect(matchesCategoryQuery('Électricité', 'elec')).toBe(true);
    expect(matchesCategoryQuery('Frais bancaires', 'banc')).toBe(true);
    expect(matchesCategoryQuery('Santé / Pharmacie', 'pharma')).toBe(true);
  });

  it('does not match inside a word', () => {
    expect(matchesCategoryQuery('Animaux', 'ma')).toBe(false);
    expect(matchesCategoryQuery('Supermarché', 'ma')).toBe(false);
    expect(matchesCategoryQuery('Pharmacie', 'ma')).toBe(false);
  });

  it('needs every typed word to match a word of the name', () => {
    expect(matchesCategoryQuery('Maison entretien', 'ma ent')).toBe(true);
    expect(matchesCategoryQuery('Maison', 'ma ent')).toBe(false);
  });

  it('matches everything on an empty or blank query', () => {
    expect(matchesCategoryQuery('Maison', '')).toBe(true);
    expect(matchesCategoryQuery('Maison', '   ')).toBe(true);
  });
});

describe('buildCategoryTree', () => {
  it('orders parents alphabetically with their children right under them', () => {
    const cats = [
      cat(1, 'Maison'),
      cat(2, 'Électricité', 1),
      cat(3, 'Assurance', 1),
      cat(4, 'Alimentation'),
      cat(5, 'Courses', 4),
    ];
    const tree = buildCategoryTree(cats);
    expect(tree.map((e) => [e.category.name, e.depth])).toEqual([
      ['Alimentation', 0],
      ['Courses', 1],
      ['Maison', 0],
      ['Assurance', 1],
      ['Électricité', 1],
    ]);
  });

  it('shows a child whose parent is missing as a top-level entry', () => {
    const tree = buildCategoryTree([cat(2, 'Orphan', 99), cat(1, 'Zeta')]);
    expect(tree.map((e) => [e.category.name, e.depth])).toEqual([
      ['Orphan', 0],
      ['Zeta', 0],
    ]);
  });
});

describe('filterCategoryTree', () => {
  const cats = [
    cat(1, 'Maison'),
    cat(2, 'Électricité', 1),
    cat(3, 'Animaux'),
    cat(4, 'Supermarché'),
    cat(5, 'Loisirs'),
    cat(6, 'Matériel', 5),
  ];

  it('keeps only the categories whose own name matches', () => {
    const out = filterCategoryTree(cats, 'ma');
    expect(out.map((e) => e.category.name)).toEqual(['Matériel', 'Maison']); // tree order: Loisirs › Matériel, then Maison
  });

  it('returns the full tree for an empty query', () => {
    expect(filterCategoryTree(cats, '')).toEqual(buildCategoryTree(cats));
  });
});
