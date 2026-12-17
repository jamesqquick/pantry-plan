import { z } from "zod";

export const expenseTotalSchema = z.number().int().safe().min(0).nullable();
