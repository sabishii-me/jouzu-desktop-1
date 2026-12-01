import { LoaderCircle } from "lucide-react";
import { DetailsPopover } from "./control-result";
import type { CardStatus } from "./settings-status";

const tone = {
  hint: "text-muted-foreground",
  busy: "text-muted-foreground",
  ok: "text-muted-foreground",
  error: "text-destructive",
} as const;

/**
 * A settings card's status line (ui-layer §6). It always takes its one line and never widens the card (its own width does not count toward the card's),
 * empty or not, so a status appearing, changing or clearing never moves the
 * card's actions or anything below it (#147). Long text is cut to the line; the
 * whole sentence is its title and the original text is behind Details.
 */
export function StatusLine({ status, className = "" }: { status: CardStatus | null; className?: string }) {
  return <div role="status" aria-live="polite" data-card-status={status?.tone ?? "none"} className={`flex h-6 w-full min-w-0 items-center gap-1 overflow-hidden text-sm [contain:inline-size] ${status ? tone[status.tone] : ""} ${className}`}>
    {status && <>
      {status.tone === "busy" && <LoaderCircle className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />}
      <span className="min-w-0 truncate" title={status.text}>{status.text}</span>
      {status.at && <span className="shrink-0 tabular-nums opacity-75">{status.at}</span>}
      {status.details && <DetailsPopover details={status.details} side="top" />}
    </>}
  </div>;
}
