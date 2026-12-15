import { and, asc, count, desc, eq, exists, inArray, isNull, sql } from "drizzle-orm";
import { recipe, recipeTag, tag, type Db } from "@/db";
import { ownerRecipeImageUrl } from "@/lib/recipes/recipe-photos";
import { recipeTitleNeedle, recipeTitleUnitWidth } from "@/lib/search/recipe-title-key";

const pageSize = 24;
const maxPage = Math.floor(Number.MAX_SAFE_INTEGER / pageSize);
const maxD1GlobBytes = 50;
const maxPendingTitleKeys = 24;

export function parseRecipeListQuery(params: URLSearchParams) {
  const value = params.get("page") ?? "";
  const page = /^\d+$/.test(value) ? Number(value) : 1;
  return {
    page: page >= 1 && page <= maxPage ? page : 1,
    search: params.get("search")?.trim() ?? "",
    tagId: params.get("tag") ?? "",
  };
}

type RecipeListQuery = ReturnType<typeof parseRecipeListQuery>;

export function recipeListHref({ search, tagId, page }: RecipeListQuery) {
  const params = new URLSearchParams();
  if (search) params.set("search", search);
  if (tagId) params.set("tag", tagId);
  if (page > 1) params.set("page", String(page));
  return params.size ? `/recipes?${params}` : "/recipes";
}

export class RecipeSearchBackfillRequiredError extends Error {
  constructor() {
    super("Recipe search title keys must be backfilled");
    this.name = "RecipeSearchBackfillRequiredError";
  }
}

export async function loadRecipeList(db: Db, userId: string, query: RecipeListQuery) {
  const { page, search, tagId } = query;
  const owned = eq(recipe.userId, userId);
  const needle = recipeTitleNeedle(search);
  const tagFilter = tagId ? exists(db.select({ id: recipeTag.id }).from(recipeTag)
    .innerJoin(tag, eq(tag.id, recipeTag.tagId))
    .where(and(eq(recipeTag.recipeId, recipe.id), eq(tag.id, tagId), eq(tag.userId, userId)))) : undefined;
  let titleKey = sql`${recipe.titleSearchKey}`;
  if (needle) {
    const pending = await db.select({ id: recipe.id, title: recipe.title }).from(recipe)
      .where(and(owned, tagFilter, isNull(recipe.titleSearchKey))).limit(maxPendingTitleKeys + 1);
    if (pending.length > maxPendingTitleKeys) throw new RecipeSearchBackfillRequiredError();
    if (pending.length) {
      // Cover a few edits from the previous Worker during rollout without mutating data on GET.
      const keys = JSON.stringify(pending.map(({ id, title }) => ({ id, title, key: recipeTitleNeedle(title) })));
      titleKey = sql`coalesce(${recipe.titleSearchKey}, (
        select json_extract(value, '$.key') from json_each(${keys})
        where json_extract(value, '$.id') = ${recipe.id}
          and json_extract(value, '$.title') = ${recipe.title}
      ))`;
    }
  }
  const exactMatch = sql`instr(${titleKey}, ${needle}) > 0`;
  // D1 limits LIKE/GLOB patterns more tightly than stock SQLite. Walk the
  // encoded title with instr(), consuming the earliest available matching unit
  // each time, just as the JavaScript subsequence matcher does.
  const subsequence = sql`case
    when ${exactMatch} then 1
    when length(${titleKey}) < ${needle.length} then 0
    else exists (
      with recursive matched(tail, queryOffset, position) as (
        values (${titleKey}, 1,
          instr(${titleKey}, substr(${needle}, 1, ${recipeTitleUnitWidth})))
        union all
        select substr(tail, position + ${recipeTitleUnitWidth}),
          queryOffset + ${recipeTitleUnitWidth},
          instr(substr(tail, position + ${recipeTitleUnitWidth}),
            substr(${needle}, queryOffset + ${recipeTitleUnitWidth}, ${recipeTitleUnitWidth}))
        from matched
        where position > 0 and queryOffset < ${needle.length - recipeTitleUnitWidth + 1}
      )
      select 1 from matched
      where position > 0 and queryOffset = ${needle.length - recipeTitleUnitWidth + 1}
    )
  end`;
  const filtered = !!(search || tagId);
  const pattern = `${needle.replaceAll(":", "*:")}*`;
  const searchWhere = !needle ? undefined
    : pattern.length <= maxD1GlobBytes ? sql`${titleKey} glob ${pattern}`
    : subsequence;

  const where = and(owned, searchWhere, tagFilter);
  const ordering = [desc(recipe.updatedAt), desc(recipe.id)];
  if (needle) ordering.unshift(desc(exactMatch));

  const [results, [{ total }], allTags] = await Promise.all([
    db.select({
      id: recipe.id,
      title: recipe.title,
      imageUrl: recipe.imageUrl,
      imageStorageKey: recipe.imageStorageKey,
      sourceUrl: recipe.sourceUrl,
      servings: recipe.servings,
      prepTimeMinutes: recipe.prepTimeMinutes,
      cookTimeMinutes: recipe.cookTimeMinutes,
      totalTimeMinutes: recipe.totalTimeMinutes,
    }).from(recipe).where(where).orderBy(...ordering)
      .limit(filtered ? pageSize + 1 : pageSize).offset((page - 1) * pageSize),
    db.select({ total: count() }).from(recipe).where(owned),
    db.select({ id: tag.id, name: tag.name, n: count() }).from(tag)
      .innerJoin(recipeTag, eq(recipeTag.tagId, tag.id))
      .where(and(eq(tag.userId, userId), exists(db.select({ id: recipe.id }).from(recipe)
        .where(and(eq(recipe.id, recipeTag.recipeId), owned))))).groupBy(tag.id, tag.name),
  ]);

  const rows = results.slice(0, pageSize);
  const tagsByRecipe = new Map<string, { id: string; name: string }[]>();
  if (rows.length) {
    const pageTags = await db.select({ recipeId: recipeTag.recipeId, id: tag.id, name: tag.name })
      .from(recipeTag).innerJoin(tag, eq(tag.id, recipeTag.tagId))
      .where(and(inArray(recipeTag.recipeId, rows.map(({ id }) => id)), eq(tag.userId, userId)))
      .orderBy(asc(tag.name), asc(tag.id));
    for (const { recipeId, ...pageTag } of pageTags) {
      const tags = tagsByRecipe.get(recipeId) ?? [];
      tags.push(pageTag);
      tagsByRecipe.set(recipeId, tags);
    }
  }

  const totalPages = filtered ? null : Math.max(1, Math.ceil(total / pageSize));
  return {
    recipes: rows.map(({ imageStorageKey, ...row }) => ({
      ...row,
      imageUrl: ownerRecipeImageUrl({ ...row, imageStorageKey }),
      tags: tagsByRecipe.get(row.id) ?? [],
    })),
    allTags,
    total,
    hasNext: totalPages === null ? results.length > pageSize : page < totalPages,
    totalPages,
  };
}
