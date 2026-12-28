import { createContext, useContext } from "react";
import { controlValue, defaultSetting, type WidgetSettings } from "@shared/atlas-home-preferences";
import type { Widget } from "./home-layout";
export const WidgetOptions = createContext<WidgetSettings>({});
export function useChoices(id: Widget) {
  return useContext(WidgetOptions)[id] ?? defaultSetting(id);
}

export function useRowLimit(id: Widget, fallback: number) {
  const value = controlValue(useChoices(id), id === "status" ? "links" : "rows");
  return value === "default" ? fallback : Number(value);
}
export const PreviewNodes = createContext<Record<Widget, React.ReactNode> | null>(null);
export const PreviewMode = createContext(false);
export function useWidgetPreview() {
  return useContext(PreviewMode);
}
