"use client";

import { useEffect } from "react";
import { markRead } from "../actions";

export function MarkRead({ conversationId, unread }: { conversationId: string; unread: number }) {
  useEffect(() => {
    if (unread > 0) void markRead(conversationId);
  }, [conversationId, unread]);
  return null;
}
