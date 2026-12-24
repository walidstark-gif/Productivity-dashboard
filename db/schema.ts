import { index, integer, jsonb, pgTable, primaryKey, text, uuid } from "drizzle-orm/pg-core";

export type Category = "focus" | "meetings" | "personal" | "break";
export type Priority = "Normal" | "Important" | "Urgent";

export type Block = {
  id: string;
  name: string;
  start: string;
  end: string;
  category: Category;
};

export type Task = {
  id: string;
  name: string;
  priority: Priority;
  done: boolean;
};

export type Plan = {
  blocks: Block[];
  tasks: Task[];
};

export const dailyPlans = pgTable("daily_plans", {
  owner: text().notNull(),
  day: text().notNull(),
  revision: integer().notNull(),
  plan: jsonb().$type<Plan>().notNull(),
}, (table) => [primaryKey({ columns: [table.owner, table.day] })]);

export const focusSessions = pgTable("focus_sessions", {
  owner: text().notNull(),
  id: uuid().notNull(),
  day: text().notNull(),
}, (table) => [
  primaryKey({ columns: [table.owner, table.id] }),
  index("focus_sessions_owner_day_idx").on(table.owner, table.day),
]);
