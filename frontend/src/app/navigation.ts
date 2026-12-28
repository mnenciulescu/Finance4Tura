// Single source for the tab bar, the Money segments and the account sheet.

import type { IconName } from "../ui/icons/Icon";
import { ONE_PAGE_MIN_WIDTH } from "./onePage";

export const ADMIN_USER = "nenciulescu";

export type TabId = "today" | "money" | "library" | "hq" | "log";

export interface TabDef {
  id: TabId;
  label: string;
  icon: IconName;
  root: string;
  /** Whether a pathname belongs to this tab's own screens. */
  owns: (pathname: string) => boolean;
}

export const TABS: TabDef[] = [
  { id: "today",   label: "Today",   icon: "today",   root: "/",        owns: p => p === "/" },
  { id: "money",   label: "Money",   icon: "money",   root: "/money",   owns: p => p === "/money" || p.startsWith("/money/") },
  { id: "library", label: "Library", icon: "library", root: "/library", owns: p => p === "/library" || p.startsWith("/library/") },
  { id: "hq",      label: "HQ",      icon: "hq",      root: "/hq",      owns: p => p === "/hq" || p.startsWith("/hq/") },
  { id: "log",     label: "Yearly Log", icon: "yearlyLog", root: "/yearly-log", owns: p => p === "/yearly-log" },
];

/** Screens pushed from the account sheet onto whichever tab opened them. */
export const ACCOUNT_SCREENS = ["/settings", "/backstage", "/admin"];

export function tabForPath(pathname: string, ownerTab?: TabId | null): TabId {
  const own = TABS.find(t => t.owns(pathname));
  if (own) return own.id;
  return ownerTab ?? "today";
}

export interface MoneySegment {
  id: "budget" | "split" | "stats" | "invest";
  label: string;
  path: string;
}

export const MONEY_SEGMENTS: MoneySegment[] = [
  { id: "budget", label: "Budget", path: "/money" },
  { id: "split",  label: "Split",  path: "/money/split" },
  { id: "stats",  label: "Stats",  path: "/money/stats" },
  { id: "invest", label: "Invest", path: "/money/invest" },
];

export interface AccountItem {
  to: string;
  label: string;
  icon: IconName;
  /** "desktop": only on screens of at least ONE_PAGE_MIN_WIDTH. */
  requires?: "backstage" | "admin" | "desktop";
}

export const ACCOUNT_ITEMS: AccountItem[] = [
  { to: "/settings",  label: "Settings",  icon: "gear" },
  { to: "/backstage", label: "Backstage", icon: "terminal", requires: "backstage" },
  { to: "/admin",     label: "Admin",     icon: "shield",   requires: "admin" },
  { to: "/one-page",  label: "One-Page (Desktop)", icon: "globe", requires: "desktop" },
];

/** Drops items the current user or app settings don't allow. */
export function visibleItems<T extends { requires?: string }>(
  items: T[],
  { backstageEnabled, username }: { backstageEnabled?: boolean; username?: string | null },
): T[] {
  return items.filter(item => {
    if (item.requires === "backstage") return !!backstageEnabled;
    if (item.requires === "admin") return username === ADMIN_USER;
    if (item.requires === "desktop") return typeof window !== "undefined" && window.innerWidth >= ONE_PAGE_MIN_WIDTH;
    return true;
  });
}
