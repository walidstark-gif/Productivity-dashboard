import { randomUUID } from "node:crypto";
import type { Config, Context } from "@netlify/functions";
import { and, eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { changePlan, isId, PlannerError } from "../../db/planner.js";
import { dailyPlans, focusSessions } from "../../db/schema.js";

function response(data: object, init: ResponseInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("Cache-Control", "private, no-store");
  return Response.json(data, { ...init, headers });
}

function validDay(day: string | null): day is string {
  if (!day || day.length !== 10 || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day < "1900-01-01") return false;
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === day;
}

async function readAction(request: Request) {
  const mediaType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (mediaType !== "application/json") throw new PlannerError("Send planner changes as JSON.", 415);
  const data: unknown = await request.json().catch(() => null);
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new PlannerError("This planner change could not be read.");
  }
  return data as Record<string, unknown>;
}

async function readPlan(owner: string, day: string) {
  const [entry] = await db.select({ revision: dailyPlans.revision, plan: dailyPlans.plan })
    .from(dailyPlans)
    .where(and(eq(dailyPlans.owner, owner), eq(dailyPlans.day, day)));
  return entry ?? { revision: 0, plan: { blocks: [], tasks: [] } };
}

function countSessions(owner: string, day: string) {
  return db.$count(focusSessions, and(eq(focusSessions.owner, owner), eq(focusSessions.day, day)));
}

function conflict() {
  return new PlannerError("This day changed in another tab. Review the latest plan and try again.", 409);
}

async function savePlan(owner: string, day: string, data: Record<string, unknown>) {
  if (typeof data.revision !== "number" || !Number.isSafeInteger(data.revision) || data.revision < 0) {
    throw new PlannerError("This planner change is missing a valid revision.");
  }
  const current = await readPlan(owner, day);
  if (data.revision !== current.revision) throw conflict();

  const plan = changePlan(current.plan, data);
  const revision = current.revision + 1;
  const saved = current.revision === 0
    ? await db.insert(dailyPlans).values({ owner, day, plan, revision })
      .onConflictDoNothing({ target: [dailyPlans.owner, dailyPlans.day] })
      .returning({ revision: dailyPlans.revision })
    : await db.update(dailyPlans).set({ plan, revision })
      .where(and(eq(dailyPlans.owner, owner), eq(dailyPlans.day, day), eq(dailyPlans.revision, current.revision)))
      .returning({ revision: dailyPlans.revision });

  if (!saved.length) throw conflict();
  return response({ plan, revision });
}

export const config: Config = { path: "/api/planner" };

export default async function planner(request: Request, context: Context) {
  if (request.method !== "GET" && request.method !== "POST") {
    return response({ error: "This endpoint accepts GET and POST." }, { status: 405, headers: { Allow: "GET, POST" } });
  }

  const url = new URL(request.url);
  const day = url.searchParams.get("day");
  if (!validDay(day)) return response({ error: "Choose a valid date." }, { status: 400 });

  const cookieName = "focus_desk_owner";
  const existingOwner = context.cookies.get(cookieName);
  const owner = isId(existingOwner) ? existingOwner : null;

  try {
    if (request.method === "GET") {
      const workspace = owner ?? randomUUID();
      const [daily, sessions] = await Promise.all([readPlan(workspace, day), countSessions(workspace, day)]);
      if (!owner) {
        context.cookies.set({
          name: cookieName,
          value: workspace,
          path: "/",
          httpOnly: true,
          sameSite: "Lax",
          secure: url.protocol === "https:",
          maxAge: 365 * 24 * 60 * 60,
        });
      }
      return response({ ...daily, sessions });
    }

    const origin = request.headers.get("origin");
    if (origin && origin !== url.origin) throw new PlannerError("Open Focus Desk directly to save changes.", 403);
    if (!owner) throw new PlannerError("Allow cookies for Focus Desk and reload the planner to save changes.", 403);

    const data = await readAction(request);
    if (data.action === "record-focus") {
      if (!isId(data.id)) throw new PlannerError("This focus session has an invalid ID.");
      await db.insert(focusSessions).values({ owner, day, id: data.id })
        .onConflictDoNothing({ target: [focusSessions.owner, focusSessions.id] });
      return response({ sessions: await countSessions(owner, day) });
    }
    return await savePlan(owner, day, data);
  } catch (error) {
    if (error instanceof PlannerError) return response({ error: error.message }, { status: error.status });
    console.error("Focus Desk could not complete a planner request.");
    return response({ error: "Couldn’t connect to Focus Desk. Please try again." }, { status: 503 });
  }
}
