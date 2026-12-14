import { createContext, useContext } from "react";
import { defaultSetting, type WidgetSettings } from "@shared/atlas-home-preferences";
import type { Widget } from "./home-layout";
export const WidgetOptions = createContext<WidgetSettings>({});
export function useChoices(id: Widget) {
  return useContext(WidgetOptions)[id] ?? defaultSetting(id);
}
