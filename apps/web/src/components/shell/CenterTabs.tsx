import * as Tabs from "@radix-ui/react-tabs";
import type { ReactNode } from "react";
import { TABS, type TabKey } from "../../lib/selection";

export interface CenterTabsProps {
  tab: TabKey;
  onTab: (tab: TabKey) => void;
  gapCount: number;
  /** Present only for live runs; undefined hides the Review and Research agenda tabs. */
  reviewCount?: number;
  agendaCount?: number;
  panels: Record<TabKey, ReactNode>;
}

const trigger =
  "py-2 text-muted data-[state=active]:text-ink data-[state=active]:font-semibold data-[state=active]:border-b-2 data-[state=active]:border-ink";

function Count({ n, className = "" }: { n: number; className?: string }) {
  return <span className={`ml-1 font-mono text-[11px] ${className}`}>{n}</span>;
}

export function CenterTabs({ tab, onTab, gapCount, reviewCount, agendaCount, panels }: CenterTabsProps) {
  const visible = TABS.filter((t) => (t === "review" || t === "agenda" ? reviewCount !== undefined : true));
  // A tab without a trigger (e.g. ?tab=review in demo mode) falls back to Matrix without
  // touching the URL, so it activates once the run loads and the tab becomes visible.
  const effective = visible.includes(tab) ? tab : "matrix";
  return (
    <Tabs.Root value={effective} onValueChange={(v) => onTab(v as TabKey)}>
      <Tabs.List className="flex gap-[22px] border-b border-line px-7 font-sans text-sm">
        <Tabs.Trigger value="matrix" className={trigger}>Matrix</Tabs.Trigger>
        <Tabs.Trigger value="gaps" className={trigger}>Gaps<Count n={gapCount} /></Tabs.Trigger>
        <Tabs.Trigger value="provenance" className={trigger}>Provenance</Tabs.Trigger>
        {reviewCount !== undefined && (
          <Tabs.Trigger value="review" className={trigger}>Review<Count n={reviewCount} className="text-gap" /></Tabs.Trigger>
        )}
        {agendaCount !== undefined && (
          <Tabs.Trigger value="agenda" className={trigger}>Research agenda<Count n={agendaCount} /></Tabs.Trigger>
        )}
      </Tabs.List>
      {visible.map((t) => (
        <Tabs.Content key={t} value={t} className="px-7 py-4">
          {panels[t]}
        </Tabs.Content>
      ))}
    </Tabs.Root>
  );
}
