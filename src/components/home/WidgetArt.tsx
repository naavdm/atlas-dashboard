import { memo, useId } from "react";
import { Check, CloudRain, CloudSun, Play, Sun, type LucideIcon } from "lucide-react";
import type { Visual } from "./library-index";
import type { Widget } from "./home-layout";

// These are layout illustrations, deliberately independent of the runtime
// widgets. No record values, charts from accounts, video or live subscriptions.
type Props = { id: Widget; visual: Visual; icon: LucideIcon; clock: string };
export const WidgetArt = memo(function WidgetArt({ id, visual, icon: Icon, clock }: Props) {
  const gradient = useId();
  const bar = (x: number, y: number, width: number, opacity = 0.32, height = 5) => (
    <rect x={x} y={y} width={width} height={height} rx={height / 2} opacity={opacity} />
  );
  function drawing() {
    switch (visual) {
      case "twin":
        return (
          <>
            <g fill="none" stroke="currentColor">
              <circle cx="68" cy="58" r="48" opacity=".21" />
              <circle cx="68" cy="58" r="40" opacity=".35" strokeDasharray="1 4" />
              <path d="M20 58a48 48 0 0 1 11-31M116 58a48 48 0 0 1-12 32" opacity=".84" />
              <ellipse cx="68" cy="104" rx="33" ry="5" opacity=".36" />
            </g>
            <image x="17" y="0" width="102" height="115" href="/atlas/home-twin-confident-breath-v1.png" />
            {[42, 62, 32, 55].map((w, i) => (
              <g key={i} transform={`translate(137 ${18 + i * 22})`}>
                <circle cx="3" cy="6" r="3" opacity=".75" />
                {bar(16, 0, 45, 0.33, 4)}
                {bar(16, 9, 65, 0.14, 3)}
                {bar(16, 9, w, 0.94, 3)}
              </g>
            ))}
          </>
        );
      case "line": {
        const path =
          id === "quota"
            ? "M12 30H36L40 42H60L64 53H83L86 67H103V23H130L136 36H166L173 51H191L196 64H220"
            : "M12 68Q30 24 48 47T86 56T120 34T160 47T194 40L220 24";
        return (
          <>
            <defs>
              <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                <stop stopColor="currentColor" stopOpacity=".4" />
                <stop offset="1" stopColor="currentColor" stopOpacity=".01" />
              </linearGradient>
            </defs>
            {[23, 45, 67, 89].map((y) => (
              <path key={y} d={`M12 ${y}h208`} stroke="currentColor" opacity=".12" />
            ))}
            <path d={path + " V90H12Z"} fill={`url(#${gradient})`} />
            <path d={path} fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinejoin="round" />
            <circle cx="220" cy={id === "quota" ? 64 : 24} r="3.7" />
            {[12, 73, 137, 199].map((x) => (
              <g key={x}>{bar(x, 100, 21, 0.27, 3)}</g>
            ))}
          </>
        );
      }
      case "tasks":
      case "agenda":
      case "timeline":
      case "status":
        return (
          <>
            {visual === "timeline" && <path d="M21 21v72" stroke="currentColor" opacity=".32" />}
            {[89, 116, 72, 97].map((w, i) => (
              <g key={i} transform={`translate(14 ${14 + i * 24})`}>
                {visual === "tasks" ? (
                  <>
                    <rect
                      x="0"
                      y="0"
                      width="14"
                      height="14"
                      rx="4"
                      fillOpacity={i === 1 ? 1 : 0.06}
                      stroke="currentColor"
                    />
                    {i === 1 && <Check size={12} x={1} y={1} strokeWidth={3} color="#062331" />}
                  </>
                ) : visual === "agenda" ? (
                  <rect width="4" height="16" rx="2" opacity={1 - i * 0.15} />
                ) : (
                  <circle
                    cx="7"
                    cy="7"
                    r={visual === "status" ? 4 : 5}
                    fill={visual === "status" && i === 3 ? "#8eacbf" : "currentColor"}
                  />
                )}
                {bar(26, 3, w, i === 1 && visual === "tasks" ? 0.26 : 0.64, 5)}
                {bar(26, 12, w * 0.55, 0.18, 3)}
                {bar(162, 2, 38, i === 0 ? 0.37 : 0.17, 11)}
              </g>
            ))}
          </>
        );
      case "projects":
        return (
          <>
            {[0, 1, 2].map((i) => (
              <g key={i} transform={`translate(${8 + i * 74} 16)`}>
                <rect width="66" height="83" rx="9" opacity=".08" />
                <rect x="5" y="5" width="56" height="40" rx="6" opacity=".16" />
                <g fill="none" stroke="currentColor" transform="translate(33 25)">
                  <ellipse rx="23" ry="9" transform={`rotate(${i * 35 - 35})`} />
                  <ellipse rx="20" ry="11" opacity=".5" transform={`rotate(${35 - i * 35})`} />
                  <circle r="5" fill="currentColor" />
                </g>
                {bar(7, 53, 34 + i * 6, 0.64)}
                {bar(7, 68, 52, 0.16, 4)}
                {bar(7, 68, 42 - i * 10, 0.9, 4)}
              </g>
            ))}
          </>
        );
      case "timer":
      case "clock":
        return (
          <>
            <text x="116" y="57" textAnchor="middle" fontSize="39" fontWeight="500" letterSpacing="1">
              {visual === "clock" ? clock : id === "focus" ? "25:00" : "00:00"}
            </text>
            {visual === "clock" ? (
              bar(68, 76, 96, 0.4)
            ) : (
              <>
                {bar(73, 72, 86, 0.18, 20)}
                <Play x={109} y={75} size={14} fill="currentColor" />
              </>
            )}
          </>
        );
      case "ring":
        return (
          <>
            <circle cx="116" cy="58" r="43" fill="none" stroke="currentColor" strokeWidth="7" opacity=".15" />
            <circle
              cx="116"
              cy="58"
              r="43"
              fill="none"
              stroke="currentColor"
              strokeWidth="7"
              strokeLinecap="round"
              strokeDasharray="192 271"
              transform="rotate(-90 116 58)"
            />
            <Icon x={101} y={43} size={30} fill="none" />
          </>
        );
      case "bars":
        return (
          <>
            {[35, 61, 41, 75, 54, 67, 87].map((h, i) => (
              <g key={i}>
                <rect
                  x={20 + i * 28}
                  y={98 - h}
                  width="16"
                  height={h}
                  rx="4"
                  opacity={i === 6 ? 1 : 0.32 + i * 0.06}
                />
                {bar(21 + i * 28, 104, 14, 0.2, 3)}
              </g>
            ))}
          </>
        );
      case "meters":
        return (
          <>
            {[140, 83, 115]
              .slice(0, ["budget", "storage", "week", "custom", "trajectory"].includes(id) ? 1 : 3)
              .map((w, i, all) => (
                <g key={i} transform={`translate(21 ${all.length === 1 ? 62 : 14 + i * 33})`}>
                  {all.length === 1 ? (
                    <Icon x={80} y={-42} size={30} fill="none" />
                  ) : (
                    bar(0, 0, 68 + i * 10, 0.5)
                  )}
                  {bar(0, 12, 190, 0.15, 7)}
                  {bar(0, 12, w, 0.9, 7)}
                </g>
              ))}
          </>
        );
      case "heat":
        return (
          <>
            {Array.from({ length: 60 }, (_, i) => (
              <rect
                key={i}
                x={21 + (i % 12) * 16}
                y={19 + Math.floor(i / 12) * 16}
                width="12"
                height="12"
                rx="3"
                opacity={0.13 + ((i * 7) % 11) * 0.08}
              />
            ))}
          </>
        );
      case "forecast":
        return (
          <>
            <CloudSun x={34} y={22} size={56} fill="none" />
            {bar(110, 35, 75, 0.8, 11)}
            {bar(110, 55, 50, 0.4)}
            {[Sun, CloudSun, CloudRain, CloudSun, Sun].map((Day, i) => (
              <Day key={i} x={32 + i * 38} y={85} size={16} fill="none" />
            ))}
          </>
        );
      case "chips":
        return (
          <>
            {[66, 42, 58, 43, 64, 58].map((w, i) => (
              <rect
                key={i}
                x={[23, 99, 151, 23, 76, 150][i]}
                y={28 + Math.floor(i / 3) * 36}
                width={w}
                height="26"
                opacity={0.24 + i * 0.08}
                rx="9"
              />
            ))}
          </>
        );
      case "note":
        return (
          <>
            <Icon size={22} x={21} y={18} fill="none" />
            {bar(55, 25, 85, 0.77, 7)}
            {bar(22, 52, 182, 0.42)}
            {bar(22, 69, 166, 0.38)}
            {bar(22, 86, 120, 0.32)}
          </>
        );
      case "builder":
        return (
          <>
            <rect
              x="61"
              y="19"
              width="110"
              height="78"
              rx="14"
              fillOpacity=".08"
              stroke="currentColor"
              strokeDasharray="5 6"
            />
            <Icon size={32} x={100} y={42} fill="none" />
          </>
        );
    }
  }
  return (
    <svg className="wl-art" viewBox="0 0 232 116" fill="currentColor" aria-hidden="true">
      {drawing()}
    </svg>
  );
});
