import type { RuntimeSession } from "./types.js";

export interface TicketDisplay {
  ticketId?: string;
  ticketSubtitle?: string;
  ticketDescription?: string;
}

/** The ticket a row shows, shared by the dashboard and the web app: context copy for another ticket than the workflow's is not shown. */
export function ticketDisplay(session: RuntimeSession): TicketDisplay {
  const runtimeId = session.workflow?.ticketId;
  const contextTicket = session.context?.ticket;
  if (runtimeId && contextTicket?.id !== runtimeId) return { ticketId: runtimeId };
  const ticketId = runtimeId ?? contextTicket?.id;
  return ticketId ? {
    ticketId,
    ...(contextTicket?.subtitle ? { ticketSubtitle: contextTicket.subtitle } : {}),
    ...(contextTicket?.description ? { ticketDescription: contextTicket.description } : {}),
  } : {};
}
