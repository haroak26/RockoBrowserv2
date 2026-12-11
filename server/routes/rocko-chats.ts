import type { Express } from "express";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { rockoChats, type User } from "@shared/schema";
import { requireAuth } from "./helpers";

const chatIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[A-Za-z0-9_-]+$/, "Invalid chat id");

const chatSchema = z
  .object({
    id: chatIdSchema,
    title: z.string().trim().min(1).max(200),
    updatedAt: z.number().int().nonnegative(),
    pinned: z.boolean().optional(),
    messages: z.array(z.unknown()).max(5_000),
  })
  .passthrough();

const saveChatSchema = z.object({ chat: chatSchema });

const MAX_CHATS = 200;

export function registerRockoChatRoutes(app: Express): void {
  app.get("/api/rocko/chats", requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const rows = await db
        .select()
        .from(rockoChats)
        .where(eq(rockoChats.userId, user.id))
        .orderBy(desc(rockoChats.updatedAt))
        .limit(MAX_CHATS);
      return res.json({ chats: rows.map((row) => row.data) });
    } catch (error) {
      console.error("[rocko/chats] list failed:", error);
      return res.status(500).json({ message: "Failed to load chats" });
    }
  });

  app.put("/api/rocko/chats/:id", requireAuth, async (req, res) => {
    const parsed = saveChatSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Invalid chat payload" });
    }
    const chatId = String(req.params.id);
    if (parsed.data.chat.id !== chatId) {
      return res.status(400).json({ message: "Chat id mismatch" });
    }

    try {
      const user = req.user as User;
      const chat = parsed.data.chat;
      await db
        .insert(rockoChats)
        .values({
          userId: user.id,
          id: chat.id,
          title: chat.title,
          pinned: chat.pinned ?? false,
          data: chat,
          updatedAt: new Date(chat.updatedAt),
        })
        .onConflictDoUpdate({
          target: [rockoChats.userId, rockoChats.id],
          set: {
            title: chat.title,
            pinned: chat.pinned ?? false,
            data: chat,
            updatedAt: new Date(chat.updatedAt),
          },
        });
      return res.json({ ok: true });
    } catch (error) {
      console.error("[rocko/chats] save failed:", error);
      return res.status(500).json({ message: "Failed to save chat" });
    }
  });

  app.delete("/api/rocko/chats/:id", requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const chatId = String(req.params.id);
      await db
        .delete(rockoChats)
        .where(and(eq(rockoChats.userId, user.id), eq(rockoChats.id, chatId)));
      return res.json({ ok: true });
    } catch (error) {
      console.error("[rocko/chats] delete failed:", error);
      return res.status(500).json({ message: "Failed to delete chat" });
    }
  });
}
