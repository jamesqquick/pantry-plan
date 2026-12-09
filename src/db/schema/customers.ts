import { index, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { cuidPk } from "./_shared";
import { user } from "./users";

export const customer = sqliteTable("Customer", {
  id: cuidPk(),
  userId: text("userId").notNull().references(() => user.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  searchName: text("searchName").notNull(),
  phone: text("phone"),
  phoneDigits: text("phoneDigits"),
  email: text("email"),
  deliveryAddress: text("deliveryAddress"),
}, (t) => [index("Customer_userId_searchName_id_idx").on(t.userId, t.searchName, t.id)]);
