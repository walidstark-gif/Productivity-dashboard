import { randomUUID } from "node:crypto";
import type { Block, Category, Plan, Priority, Task } from "./schema.js";

const categories = new Set<Category>(["focus", "meetings", "personal", "break"]);
const priorities = new Set<Priority>(["Normal", "Important", "Urgent"]);
const timePattern = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const entryLimit = 200;

export class PlannerError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export function isId(value: unknown): value is string {
  return typeof value === "string" && value.length === 36 && uuidPattern.test(value);
}

function name(value: unknown, max: number) {
  const title = typeof value === "string" ? value.trim() : "";
  if (!title || title.length > max) {
    throw new PlannerError(`Enter a title between 1 and ${max} characters.`);
  }
  return title;
}

function allowed<T extends string>(options: Set<T>, value: unknown): value is T {
  return typeof value === "string" && options.has(value as T);
}

function findEntry<T extends { id: string }>(entries: T[], id: unknown) {
  if (!isId(id)) throw new PlannerError("This entry has an invalid ID.");
  const index = entries.findIndex((entry) => entry.id === id);
  if (index === -1) throw new PlannerError("This entry no longer exists.", 404);
  return index;
}

function entryIndex<T extends { id: string }>(entries: T[], id: unknown) {
  if (id !== null && id !== undefined) return findEntry(entries, id);
  if (entries.length >= entryLimit) throw new PlannerError("This list has reached its daily limit.");
  return entries.length;
}

function saveBlock(blocks: Block[], data: Record<string, unknown>) {
  const index = entryIndex(blocks, data.id);
  const { start, end, category } = data;
  if (typeof start !== "string" || start.length !== 5 || typeof end !== "string" || end.length !== 5 ||
      !timePattern.test(start) || !timePattern.test(end) || start >= end) {
    throw new PlannerError("Enter a start time and a later end time.");
  }
  if (!allowed(categories, category)) throw new PlannerError("Choose a category for this block.");
  if (blocks.some((block, i) => i !== index && start < block.end && end > block.start)) {
    throw new PlannerError("This time overlaps another block. Choose a free time.");
  }

  const next = blocks.slice();
  next[index] = { id: blocks[index]?.id ?? randomUUID(), name: name(data.name, 70), start, end, category };
  return next.sort((a, b) => a.start.localeCompare(b.start));
}

function saveTask(tasks: Task[], data: Record<string, unknown>) {
  const index = entryIndex(tasks, data.id);
  const { priority } = data;
  if (!allowed(priorities, priority)) throw new PlannerError("Choose a priority for this task.");

  const previous = tasks[index];
  const next = tasks.slice();
  next[index] = {
    id: previous?.id ?? randomUUID(),
    name: name(data.name, 100),
    priority,
    done: previous?.done ?? false,
  };
  return next;
}

function examplePlan(): Plan {
  return {
    blocks: [
      { id: randomUUID(), name: "Draft the project outline", start: "09:00", end: "10:30", category: "focus" },
      { id: randomUUID(), name: "Team check-in", start: "10:45", end: "11:15", category: "meetings" },
      { id: randomUUID(), name: "Lunch and a walk", start: "12:00", end: "12:45", category: "break" },
      { id: randomUUID(), name: "Plan the rest of the week", start: "14:00", end: "14:30", category: "personal" },
    ],
    tasks: [
      { id: randomUUID(), name: "Draft the project outline", priority: "Important", done: false },
      { id: randomUUID(), name: "Send team check-in notes", priority: "Normal", done: false },
      { id: randomUUID(), name: "Review today’s priorities", priority: "Normal", done: true },
    ],
  };
}

export function changePlan(plan: Plan, data: Record<string, unknown>): Plan {
  const { blocks, tasks } = plan;
  switch (data.action) {
    case "save-block":
      return { ...plan, blocks: saveBlock(blocks, data) };
    case "delete-block": {
      const index = findEntry(blocks, data.id);
      return { ...plan, blocks: blocks.filter((_, i) => i !== index) };
    }
    case "save-task":
      return { ...plan, tasks: saveTask(tasks, data) };
    case "delete-task": {
      const index = findEntry(tasks, data.id);
      return { ...plan, tasks: tasks.filter((_, i) => i !== index) };
    }
    case "check-task": {
      const index = findEntry(tasks, data.id);
      const { done } = data;
      if (typeof done !== "boolean") throw new PlannerError("Choose whether this task is complete.");
      return { ...plan, tasks: tasks.map((task, i) => i === index ? { ...task, done } : task) };
    }
    case "sample":
      if (blocks.length || tasks.length) throw new PlannerError("The example needs a day with an empty schedule and task list.");
      return examplePlan();
    default:
      throw new PlannerError("This planner action isn’t available.");
  }
}
