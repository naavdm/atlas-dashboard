import type { ReactNode } from "react";
import { ArrowUpRight } from "lucide-react";
const names = {
  tasks: "Tasks",
  projects: "Projects",
  personal: "Personal",
  usage: "AI Usage",
  notes: "Notes",
  time: "Time",
};
export function HomePageLink({
  to,
  children,
  enabled = true,
}: {
  to: keyof typeof names;
  children: ReactNode;
  enabled?: boolean;
}) {
  if (!enabled) return <>{children}</>;
  return (
    <a className="st-home-link" href={"#" + to} title={"Open " + names[to]} aria-label={"Open " + names[to]}>
      {children}
      <ArrowUpRight size={12} aria-hidden />
    </a>
  );
}
