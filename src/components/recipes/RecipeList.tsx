import type { CSSProperties } from "react";
import { Camera, Clock3, Users } from "lucide-react";
import { formatTagName } from "@/lib/tags";
import { Button } from "@/components/ui/Button";
import { ListSearchField } from "@/components/ui/ListSearchField";
import { TagBadge } from "@/components/ui/TagBadge";
import { TagToggle } from "@/components/ui/TagToggle";
import { formatTotalTime, monogram, sourceLabel, toneFor, topTags } from "./recipe-card-utils";
import "./RecipeList.css";

export type RecipeCardData = {
  id: string;
  title: string;
  imageUrl: string | null;
  sourceUrl: string | null;
  servings: number | null;
  prepTimeMinutes: number | null;
  cookTimeMinutes: number | null;
  totalTimeMinutes: number | null;
  tags: { id: string; name: string }[];
};

export interface RecipeListProps {
  recipes: RecipeCardData[];
  allTags: { id: string; name: string; n: number }[];
  search: string;
  tagId: string;
  page: number;
  total: number;
  firstPageHref: string;
}

export default function RecipeList({
  recipes, allTags, search, tagId, page, total, firstPageHref,
}: RecipeListProps) {
  const rankedTags = topTags(allTags);
  const selectedTag = rankedTags.find((tag) => tag.id === tagId);
  const visibleTags = rankedTags.slice(0, 6);
  if (selectedTag && !visibleTags.includes(selectedTag)) visibleTags.push(selectedTag);
  const hiddenTags = rankedTags.filter((tag) => !visibleTags.includes(tag));
  const renderTag = (tag: (typeof rankedTags)[number]) => (
    <TagToggle key={tag.id} selected={tagId === tag.id} name="tag"
      value={tagId === tag.id ? "" : tag.id} count={tag.n}
      size="default" className="min-h-11">
      {formatTagName(tag.name)}
    </TagToggle>
  );

  if (!total && page === 1 && !search && !tagId) {
    return (
      <div className="recipe-empty">
        <div className="mx-auto mb-4 inline-flex h-14 w-14 items-center justify-center rounded-full bg-primary-icon-bg text-primary-icon-fg">
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-7 w-7"
            aria-hidden="true"
          >
            <path d="M17 21a1 1 0 0 0 1-1v-5.35c0-.457.316-.844.727-1.041a4 4 0 0 0-2.134-7.589 5 5 0 0 0-9.186 0 4 4 0 0 0-2.134 7.588c.411.198.727.585.727 1.041V20a1 1 0 0 0 1 1Z" />
            <path d="M6 17h12" />
          </svg>
        </div>
        <h2 className="font-display text-xl text-card-foreground">
          Your recipe box is empty
        </h2>
        <p className="mt-1 text-body text-muted-foreground">
          Create your first recipe to start planning meals.
        </p>
        <Button href="/recipes/new" className="mt-6">
          New recipe
        </Button>
      </div>
    );
  }

  return (
    <div className="recipe-list">
      <form className="recipe-toolbar" action="/recipes" method="get" role="search">
        <ListSearchField id="recipe-search" label="Search recipes by title" placeholder="Search your recipes"
          search={search} submitName="tag" submitValue={tagId} />

        <div className="recipe-filter-row">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter by tag">
            <TagToggle
              selected={!tagId}
              name="tag"
              value=""
              count={total}
              size="default"
              className="min-h-11"
            >
              All
            </TagToggle>
            {visibleTags.map(renderTag)}
          </div>
          <p className="recipe-result-count" role="status" aria-atomic="true">
            Showing {recipes.length} of {total}
          </p>
        </div>
        {hiddenTags.length > 0 && (
          <details>
            <summary className="recipe-more-tags w-fit">+{hiddenTags.length} more {hiddenTags.length === 1 ? "tag" : "tags"}</summary>
            <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="More tags">
              {hiddenTags.map(renderTag)}
            </div>
          </details>
        )}
      </form>

      {recipes.length === 0 ? (
        <div className="recipe-empty">
          <h2 className="font-display text-2xl text-foreground">
            {page > 1 ? "No recipes on this page" : "Nothing here yet."}
          </h2>
          <p className="mt-2 text-muted-foreground">
            {page > 1 ? "Return to the first page to see the results." : (
              <>No recipes match{search ? ` "${search}"` : ""}{selectedTag ? ` in ${formatTagName(selectedTag.name)}` : ""}.
                {" "}Try another search or clear the filters.</>
            )}
          </p>
          <Button
            variant="secondary"
            className="mt-6"
            href={page > 1 ? firstPageHref : "/recipes"}
          >
            {page > 1 ? "Back to first page" : "Clear search and filters"}
          </Button>
        </div>
      ) : (
        <ul className="recipe-grid" aria-label="Recipes">
          {recipes.map((r, index) => {
            const time = formatTotalTime(r);
            const source = sourceLabel(r.sourceUrl);
            return (
              <li key={r.id} style={{ "--i": Math.min(index, 12) } as CSSProperties}>
                <article className="recipe-card">
                  <div className={`recipe-media${r.imageUrl ? "" : ` recipe-fallback tone-${toneFor(r.title)}`}`}>
                    {r.imageUrl ? (
                      <img src={r.imageUrl} alt="" loading="lazy" />
                    ) : (
                      <span className="recipe-initial font-display" aria-hidden="true">{monogram(r.title)}</span>
                    )}
                    <Button
                      href={`/recipes/${r.id}/edit`}
                      variant="secondary"
                      size="sm"
                      className="recipe-add-photo transition-[opacity,color,background-color,border-color,box-shadow,transform]"
                      aria-label={r.imageUrl ? `Update photo for ${r.title}` : `Add photo to ${r.title}`}
                    >
                      <Camera aria-hidden="true" /> {r.imageUrl ? "Update" : "Add"} photo
                    </Button>
                  </div>
                  <div className="recipe-card-body">
                    <p className="recipe-source" title={source}>{source}</p>
                    <h2 className="recipe-card-title font-display">
                      <a href={`/recipes/${r.id}`}>{r.title}</a>
                    </h2>
                    {r.tags.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {r.tags.slice(0, 2).map((t) => (
                          <TagBadge key={t.id} name={t.name} size="sm" />
                        ))}
                        {r.tags.length > 2 && (
                          <span
                            className="rounded-full bg-tag px-2.5 py-1 text-xs font-semibold leading-none text-tag-foreground sm:text-[0.72rem]"
                            aria-label={`${r.tags.length - 2} more tags`}
                          >
                            +{r.tags.length - 2}
                          </span>
                        )}
                      </div>
                    )}
                    {(time != null || r.servings != null) && (
                      <div className="recipe-meta">
                        {time != null && <span><Clock3 aria-hidden="true" />{time}</span>}
                        {r.servings != null && <span><Users aria-hidden="true" />{r.servings} {r.servings === 1 ? "serving" : "servings"}</span>}
                      </div>
                    )}
                  </div>
                </article>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
