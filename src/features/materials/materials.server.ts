import { and, asc, eq, sql } from "drizzle-orm";
import { material, type Db } from "@/db";
import type { MaterialInput } from "./materials.schemas";
import { materialUnitCost } from "./materials";

export class MaterialNotFoundError extends Error {
  constructor() {
    super("Material not found.");
    this.name = "MaterialNotFoundError";
  }
}

const materialFields = {
  id: material.id,
  name: material.name,
  category: material.category,
  usageUnit: material.usageUnit,
  packageQuantity: material.packageQuantity,
  packagePriceCents: material.packagePriceCents,
  supplier: material.supplier,
  productUrl: material.productUrl,
  notes: material.notes,
};

export async function listMaterials(db: Db, userId: string, input: {
  query?: string;
  limit: number;
  offset: number;
}) {
  const { query, limit, offset } = input;
  const rows = await db.select(materialFields).from(material)
    .where(and(
      eq(material.userId, userId),
      query ? sql`instr(lower(${material.name}), lower(${query})) > 0` : undefined,
    ))
    .orderBy(asc(sql`lower(${material.name})`), asc(material.id))
    .limit(limit + 1).offset(offset);

  return {
    materials: rows.slice(0, limit).map((row) => ({ ...row, unitCostCents: materialUnitCost(row) })),
    nextOffset: rows.length > limit ? offset + limit : null,
  };
}

export async function getMaterial(db: Db, userId: string, id: string) {
  const [row] = await db.select(materialFields).from(material)
    .where(and(eq(material.id, id), eq(material.userId, userId))).limit(1);
  if (!row) throw new MaterialNotFoundError();
  return { ...row, unitCostCents: materialUnitCost(row) };
}

export async function createMaterial(db: Db, userId: string, input: MaterialInput) {
  const [saved] = await db.insert(material).values({ ...input, userId }).returning();
  return saved!;
}

export async function updateMaterial(db: Db, userId: string, input: MaterialInput & { id: string }) {
  const { id, ...values } = input;
  const [saved] = await db.update(material).set(values)
    .where(and(eq(material.id, id), eq(material.userId, userId))).returning();
  if (!saved) throw new MaterialNotFoundError();
  return saved;
}
