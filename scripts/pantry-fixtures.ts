import type { IngredientUnit } from "../src/db/schema/enums.ts";
import { recipeTitleKey } from "../src/lib/search/recipe-title-key.ts";

type IngredientLine = readonly [name: string, quantity: number, unit: IngredientUnit];
type RecipeFixture = readonly [
  id: string, title: string, tag: string, ingredients: readonly IngredientLine[],
  instructions: readonly string[],
];
type Value = string | number | null;
type Row = Record<string, Value>;

const bakerRecipes: readonly RecipeFixture[] = [
  ["focaccia", "Rosemary Sheet-Pan Focaccia", "Bread", [["Bread flour", 500, "G"], ["Water", 380, "G"], ["Instant yeast", 2, "TSP"], ["Olive oil", 4, "TBSP"], ["Rosemary", 2, "TBSP"], ["Sea salt", 2, "TSP"]], ["Mix the flour, water, yeast, and salt. Let the dough rise until puffy.", "Dimple it in an oiled pan, top with rosemary, and bake at 425°F until golden."]],
  ["rye", "Honey Rye Sandwich Loaf", "Bread", [["Rye flour", 200, "G"], ["Bread flour", 300, "G"], ["Water", 340, "G"], ["Honey", 2, "TBSP"], ["Instant yeast", 2, "TSP"]], ["Knead into a soft dough and let rise.", "Shape into a loaf, proof in a tin, and bake at 375°F."]],
  ["bagels", "Sesame Breakfast Bagels", "Bread", [["Bread flour", 450, "G"], ["Water", 270, "G"], ["Instant yeast", 2, "TSP"], ["Sesame seed", 3, "TBSP"]], ["Mix and proof a firm dough. Shape into rings.", "Boil the rings briefly, top with sesame, and bake until browned."]],
  ["brownies", "Salted Dark Chocolate Brownies", "Dessert", [["Dark chocolate", 170, "G"], ["Butter", 115, "G"], ["Sugar", 180, "G"], ["Egg", 2, "COUNT"], ["All-purpose flour", 85, "G"], ["Sea salt", 1, "PINCH"]], ["Melt chocolate and butter, then whisk in sugar and eggs.", "Fold in flour, sprinkle with salt, and bake at 350°F until just set."]],
  ["cookies", "Brown Sugar Oat Cookies", "Dessert", [["Rolled oat", 130, "G"], ["Brown sugar", 150, "G"], ["Butter", 115, "G"], ["Egg", 1, "COUNT"], ["Cinnamon", 1, "TSP"], ["All-purpose flour", 110, "G"]], ["Cream butter and sugar, then beat in the egg.", "Fold in the dry ingredients, scoop onto trays, and bake at 350°F."]],
  ["cake", "Lemon Yogurt Loaf", "Dessert", [["Lemon", 2, "COUNT"], ["Yogurt", 180, "G"], ["Sugar", 150, "G"], ["Egg", 2, "COUNT"], ["All-purpose flour", 220, "G"], ["Baking powder", 2, "TSP"]], ["Whisk lemon zest, yogurt, sugar, and eggs. Fold in flour and baking powder.", "Bake in a lined loaf tin at 350°F until a skewer comes out clean."]],
  ["scones", "Orange Cranberry Scones", "Breakfast", [["All-purpose flour", 250, "G"], ["Butter", 85, "G"], ["Orange", 1, "COUNT"], ["Dried cranberry", 70, "G"], ["Cream", 120, "G"], ["Baking powder", 2, "TSP"]], ["Rub cold butter into flour and baking powder. Add cranberries and orange zest.", "Stir in cream, cut into wedges, and bake at 400°F."]],
  ["granola", "Maple Almond Granola", "Breakfast", [["Rolled oat", 300, "G"], ["Almond", 80, "G"], ["Maple syrup", 80, "G"], ["Coconut oil", 3, "TBSP"], ["Cinnamon", 1, "TSP"]], ["Toss the oats and almonds with syrup, oil, and cinnamon.", "Spread on a tray and bake at 300°F, stirring once."]],
  ["jam", "Blueberry Chia Jam", "Pantry", [["Blueberry", 300, "G"], ["Chia seed", 2, "TBSP"], ["Lemon", 1, "COUNT"], ["Maple syrup", 2, "TBSP"]], ["Simmer berries and maple syrup until the fruit breaks down.", "Stir in lemon juice and chia seeds. Chill before serving."]],
  ["crackers", "Cracked Pepper Crackers", "Pantry", [["All-purpose flour", 150, "G"], ["Olive oil", 3, "TBSP"], ["Water", 80, "G"], ["Black pepper", 1, "TSP"], ["Sea salt", 1, "TSP"]], ["Mix and roll into a thin sheet.", "Score into squares and bake at 400°F until crisp."]],
  ["soup", "Tomato and White Bean Soup", "Dinner", [["White bean", 360, "G"], ["Canned tomato", 400, "G"], ["Onion", 1, "COUNT"], ["Garlic clove", 2, "COUNT"], ["Vegetable broth", 2, "CUP"]], ["Soften onion and garlic, then add tomatoes and broth.", "Simmer with the beans until the soup thickens."]],
  ["chili", "Smoky Sweet Potato Chili", "Dinner", [["Sweet potato", 2, "COUNT"], ["Black bean", 360, "G"], ["Canned tomato", 400, "G"], ["Cumin", 2, "TSP"], ["Smoked paprika", 2, "TSP"]], ["Toast the spices and add diced sweet potatoes, beans, and tomatoes.", "Simmer until the sweet potatoes are soft."]],
  ["salad", "Cucumber Chickpea Salad", "Lunch", [["Chickpea", 360, "G"], ["Cucumber", 1, "COUNT"], ["Feta", 75, "G"], ["Parsley", 4, "TBSP"], ["Lemon", 1, "COUNT"], ["Olive oil", 3, "TBSP"]], ["Dice the cucumber and toss with chickpeas, feta, and parsley.", "Dress with lemon juice and olive oil."]],
  ["noodles", "Ginger Sesame Noodles", "Lunch", [["Noodle", 220, "G"], ["Ginger", 1, "TBSP"], ["Soy sauce", 3, "TBSP"], ["Sesame oil", 1, "TBSP"], ["Scallion", 2, "COUNT"]], ["Cook the noodles and drain them well.", "Toss with ginger, soy sauce, and sesame oil. Finish with sliced scallions."]],
  ["tart", "Apple Almond Galette", "Dessert", [["Apple", 3, "COUNT"], ["Almond", 50, "G"], ["All-purpose flour", 160, "G"], ["Butter", 115, "G"], ["Brown sugar", 3, "TBSP"]], ["Make a rough pastry and chill it before rolling.", "Fill with sliced apples, almonds, and sugar, fold the edges, and bake at 400°F."]],
];

const cookRecipes: readonly RecipeFixture[] = [
  ["tacos", "Black Bean Breakfast Tacos", "Breakfast", [["Corn tortilla", 4, "COUNT"], ["Black bean", 180, "G"], ["Egg", 3, "COUNT"], ["Lime", 1, "COUNT"]], ["Warm the tortillas and beans.", "Scramble the eggs, assemble, and finish with lime."]],
  ["rice", "Crispy Mushroom Rice Bowl", "Dinner", [["Mushroom", 200, "G"], ["Jasmine rice", 1, "CUP"], ["Soy sauce", 2, "TBSP"], ["Ginger", 1, "TSP"]], ["Cook the rice until tender.", "Brown the mushrooms with ginger and soy sauce and spoon over the rice."]],
  ["pasta", "Pea and Basil Pasta", "Dinner", [["Pasta", 220, "G"], ["Green pea", 150, "G"], ["Basil", 4, "TBSP"], ["Parmesan", 50, "G"]], ["Cook the pasta and add the peas for the final minute.", "Toss with basil, parmesan, and a splash of pasta water."]],
  ["wrap", "Red Pepper Hummus Wrap", "Lunch", [["Flour tortilla", 2, "COUNT"], ["Hummus", 120, "G"], ["Red bell pepper", 1, "COUNT"], ["Spinach", 60, "G"]], ["Spread hummus over each tortilla.", "Add sliced pepper and spinach, then roll tightly."]],
  ["oats", "Pear and Walnut Overnight Oats", "Breakfast", [["Rolled oat", 90, "G"], ["Milk", 1, "CUP"], ["Pear", 1, "COUNT"], ["Walnut", 30, "G"]], ["Stir the oats and milk together and refrigerate overnight.", "Top with diced pear and toasted walnuts."]],
];

export const fixtureUsers = [
  { id: "seed-baker", name: "Test Baker", email: "baker@example.test" },
  { id: "seed-cook", name: "Test Cook", email: "cook@example.test" },
];

export const localExpenseReceiptFixtures = [
  {
    expenseId: "seed-baker-expense-0",
    storageKey: "expense-receipts/test-fixtures/baker-mill-and-grain.pdf",
    contentType: "application/pdf",
    filePath: "scripts/fixtures/expense-receipts/baker-mill-and-grain.pdf",
  },
  {
    expenseId: "seed-baker-expense-1",
    storageKey: "expense-receipts/test-fixtures/baker-juniper-packaging.png",
    contentType: "image/png",
    filePath: "scripts/fixtures/expense-receipts/baker-juniper-packaging.png",
  },
] as const;

const customerNames = [
  "Maple Street Café", "North Pier Books", "Juniper Studio", "Cedar Lane Co-op",
  "Silver Birch Market", "Riverbend Club", "Sunnybrook Garden", "Orchard House",
  "Stonebridge Library", "Westwind Workshop", "Pinecrest Pantry", "Bluebird Events",
  "Clover Hill Stand", "Willow Room", "Lakeview Arts", "Golden Hour Coffee",
  "Red Kite Studio", "Cobalt Corner", "Fern Hall", "Morning Bell Market",
];

const materials = [
  { name: "Kraft pastry box", category: "Boxes & containers", usageUnit: "each", packageQuantity: 25, packagePriceCents: 1875 },
  { name: "Parchment roll", category: "Wrapping & liners", usageUnit: "ft", packageQuantity: 75, packagePriceCents: 599 },
  { name: "Paper bread bag", category: "Bags", usageUnit: "each", packageQuantity: 50, packagePriceCents: 1250 },
  { name: "Round ingredient label", category: "Labels & print", usageUnit: "each", packageQuantity: 100, packagePriceCents: 450 },
];

const purchases = [
  ["Mill & Grain", "Bread flour", "default-ingredients", 1249],
  ["Juniper Packaging", "Pastry boxes", "default-packaging", 1875],
  ["Orchard Farm Stand", "Seasonal fruit", "default-ingredients", 960],
  ["Copper Kitchen Supply", "Sheet pan", "default-equipment", 2200],
  ["Bluebird Print Shop", "Menu cards", "default-marketing", 1450],
  ["Parcel Lane", "Local delivery", "default-shipping-and-delivery", 750],
] as const;

const dateAt = (day: number) => Date.UTC(2026, 11, day);
const calendarDate = (day: number) => new Date(dateAt(day)).toISOString().slice(0, 10);

export function pantryFixtures(passwordHashes: readonly string[]) {
  const tables = new Map<string, Row[]>();
  function add(table: string, row: Row) {
    const rows = tables.get(table);
    if (rows) rows.push(row);
    else tables.set(table, [row]);
  }

  fixtureUsers.forEach((user, index) => {
    add("user", user);
    add("account", {
      id: `${user.id}-password`, userId: user.id, accountId: user.id,
      providerId: "credential", password: passwordHashes[index]!,
    });
    const recipes = index === 0 ? bakerRecipes : cookRecipes;
    const ingredients = new Map<string, string>();
    for (const [recipeKey, title, tag, lines, instructions] of recipes) {
      const recipeId = `${user.id}-${recipeKey}`;
      const tagId = `${user.id}-tag-${tag.toLowerCase()}`;
      add("Recipe", {
        id: recipeId, userId: user.id, title, titleSearchKey: recipeTitleKey(title),
        servings: tag === "Dessert" ? 8 : 4, prepTimeMinutes: 15,
        createdAt: dateAt(1), updatedAt: dateAt(1),
      });
      if (!tables.get("Tag")?.some(row => row.id === tagId)) {
        add("Tag", { id: tagId, userId: user.id, name: tag });
      }
      add("RecipeTag", { id: `${recipeId}-tag`, recipeId, tagId });
      lines.forEach(([name, quantity, unit], order) => {
        let ingredientId = ingredients.get(name);
        if (!ingredientId) {
          ingredientId = `${user.id}-ingredient-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
          ingredients.set(name, ingredientId);
          add("Ingredient", {
            id: ingredientId, userId: user.id, name, normalizedName: name.toLowerCase().replaceAll("-", " "),
            defaultUnit: unit, costBasisUnit: unit === "PINCH" ? "G" : unit,
            estimatedCentsPerBasisUnit: unit === "G" ? 3 : 15,
          });
        }
        add("RecipeIngredient", {
          id: `${recipeId}-ingredient-${order}`, recipeId, ingredientId, quantity, unit,
          displayText: name, sortOrder: order,
        });
      });
      instructions.forEach((text, order) => {
        add("RecipeInstruction", { id: `${recipeId}-step-${order}`, recipeId, text, sortOrder: order });
      });
    }

    const customers = index === 0 ? customerNames : ["Harbor Table", "Linden Lunch Club"];
    customers.forEach((name, i) => {
      add("Customer", {
        id: `${user.id}-customer-${i}`, userId: user.id, name, searchName: name.toLowerCase(),
        email: `customer-${index + 1}-${i + 1}@example.test`, deliveryAddress: `${i + 1} Test Kitchen Lane`,
      });
    });
    const packaging = index === 0 ? materials : materials.slice(0, 1);
    packaging.forEach((item, i) => add("Material", { id: `${user.id}-material-${i}`, userId: user.id, ...item }));

    const statuses = ["CONFIRMED", "CONFIRMED", "READY", "CONFIRMED", "DRAFT", "COMPLETED", "CANCELLED"];
    for (let i = 0; i < (index === 0 ? 32 : 4); i++) {
      const customerIndex = i % customers.length;
      const [recipeKey, title] = recipes[i % recipes.length]!;
      const id = `${user.id}-order-${i}`;
      const day = 3 + i % 28;
      const delivery = i % 3 === 0;
      const batches = 1 + i % 3;
      add("Order", {
        id, userId: user.id, name: `${title} for ${customers[customerIndex]}`,
        customerId: `${user.id}-customer-${customerIndex}`, dueDate: calendarDate(day),
        dueTime: delivery ? "14:00" : "10:00", fulfillmentMethod: delivery ? "DELIVERY" : "PICKUP",
        deliveryAddress: delivery ? `${customerIndex + 1} Test Kitchen Lane` : null,
        status: statuses[i % statuses.length]!, totalCostCents: batches * 800,
        createdAt: dateAt(day), updatedAt: dateAt(day),
      });
      add("OrderItem", { id: `${id}-recipe`, orderId: id, recipeId: `${user.id}-${recipeKey}`, batches });
      if (i % 2 === 0) {
        const material = packaging[i % packaging.length]!;
        add("OrderMaterial", {
          id: `${id}-packaging`, orderId: id, materialId: `${user.id}-material-${i % packaging.length}`,
          name: material.name, usageUnit: material.usageUnit,
          unitCostCents: material.packagePriceCents / material.packageQuantity, quantity: batches,
        });
      }
    }

    for (let i = 0; i < (index === 0 ? 25 : 4); i++) {
      const [merchant, , categoryId, price] = purchases[i % purchases.length]!;
      const quantity = 1 + i % 3;
      const totalMinor = price * quantity;
      const id = `${user.id}-expense-${i}`;
      add("Expense", {
        id, userId: user.id, merchant, purchaseDate: calendarDate(i + 1),
        status: i % 3 === 0 ? "draft" : "confirmed", currency: "USD", categoryId,
        totalMinor,
        revision: id, createdAt: dateAt(i + 1), updatedAt: dateAt(i + 1),
      });
    }
    for (const [i, [recipeKey]] of recipes.slice(0, 3).entries()) {
      add("PlannedMeal", {
        id: `${user.id}-meal-${i}`, userId: user.id, date: dateAt(15 + i),
        mealSlot: i === 0 ? "BREAKFAST" : "DINNER", recipeId: `${user.id}-${recipeKey}`, servings: 4,
      });
    }
  });
  return tables;
}
