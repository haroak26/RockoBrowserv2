import type { Express } from "express";
import { z } from "zod";
import type { User } from "@shared/schema";
import { apiRateLimiter, requireSessionAuth } from "./helpers";
import {
  createUserRoutine,
  deleteUserRoutine,
  getUserRoutine,
  listUserRoutines,
  queueRoutineRun,
  updateUserRoutine,
} from "../lib/rocko/routines";

const schedule = z.enum(["daily", "weekdays", "weekly"]);

const routineCreate = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(400).optional(),
  prompt: z.string().trim().min(1).max(4_000),
  schedule,
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM."),
  timeZone: z.string().trim().max(80).optional(),
  enabled: z.boolean().optional(),
});

const routinePatch = routineCreate.partial();

export function registerRoutineRoutes(app: Express): void {
  app.get("/api/routines", apiRateLimiter, requireSessionAuth, async (req, res) => {
    try {
      const routines = await listUserRoutines((req.user as User).id);
      res.set("Cache-Control", "no-store");
      return res.json({ routines });
    } catch (error) {
      console.error("[routines] list failed:", error);
      return res.status(500).json({ message: "Could not load routines." });
    }
  });

  app.get(
    "/api/routines/:id",
    apiRateLimiter,
    requireSessionAuth,
    async (req, res) => {
      try {
        const routine = await getUserRoutine(
          (req.user as User).id,
          String(req.params.id),
        );
        if (!routine) return res.status(404).json({ message: "Routine not found." });
        return res.json({ routine });
      } catch (error) {
        return res.status(500).json({ message: "Could not load that routine." });
      }
    },
  );

  app.post("/api/routines", apiRateLimiter, requireSessionAuth, async (req, res) => {
    const parsed = routineCreate.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Check the routine details and try again." });
    }
    try {
      const routine = await createUserRoutine((req.user as User).id, parsed.data);
      return res.status(201).json({ routine });
    } catch (error) {
      return res.status(400).json({
        message: error instanceof Error ? error.message : "Could not create the routine.",
      });
    }
  });

  app.put(
    "/api/routines/:id",
    apiRateLimiter,
    requireSessionAuth,
    async (req, res) => {
      const parsed = routinePatch.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "Check the routine details and try again." });
      }
      try {
        const routine = await updateUserRoutine(
          (req.user as User).id,
          String(req.params.id),
          parsed.data,
        );
        return res.json({ routine });
      } catch (error) {
        return res.status(400).json({
          message: error instanceof Error ? error.message : "Could not save the routine.",
        });
      }
    },
  );

  app.delete(
    "/api/routines/:id",
    apiRateLimiter,
    requireSessionAuth,
    async (req, res) => {
      try {
        await deleteUserRoutine((req.user as User).id, String(req.params.id));
        return res.json({ ok: true });
      } catch (error) {
        return res.status(400).json({
          message: error instanceof Error ? error.message : "Could not delete the routine.",
        });
      }
    },
  );

  app.post(
    "/api/routines/:id/run",
    apiRateLimiter,
    requireSessionAuth,
    async (req, res) => {
      try {
        await queueRoutineRun((req.user as User).id, String(req.params.id));
        return res.json({ queued: true });
      } catch (error) {
        return res.status(400).json({
          message: error instanceof Error ? error.message : "Could not queue the routine.",
        });
      }
    },
  );
}
