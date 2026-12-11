import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";

export type AppNotification = {
  id: string;
  type: string;
  title: string;
  body: string | null;
  href: string | null;
  readAt: string | null;
  createdAt: string;
};

export type NotificationsResponse = {
  notifications: AppNotification[];
  unreadCount: number;
};

const NOTIFICATIONS_KEY = ["/api/notifications"] as const;

/**
 * The sidebar bell feed. Polls while the app is open so new activity shows up
 * without a reload; read-state lives on the server, so it syncs across tabs.
 */
export function useNotifications(enabled = true) {
  return useQuery<NotificationsResponse>({
    queryKey: NOTIFICATIONS_KEY,
    queryFn: async () => {
      const res = await fetch("/api/notifications", { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load notifications");
      return res.json() as Promise<NotificationsResponse>;
    },
    enabled,
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
}

/** Marks every notification read, or a single one when an id is given. */
export function useMarkNotificationsRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id?: string) => {
      const res = await fetch("/api/notifications/read", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(id ? { id } : {}),
      });
      if (!res.ok) throw new Error("Failed to update notifications");
      return res.json() as Promise<{ ok: boolean; unreadCount: number }>;
    },
    onSuccess: (data) => {
      queryClient.setQueryData<NotificationsResponse>(NOTIFICATIONS_KEY, (prev) =>
        prev
          ? {
              notifications: prev.notifications.map((n) => (n.readAt ? n : { ...n, readAt: new Date().toISOString() })),
              unreadCount: data.unreadCount,
            }
          : prev,
      );
      void queryClient.invalidateQueries({ queryKey: NOTIFICATIONS_KEY });
    },
  });
}
