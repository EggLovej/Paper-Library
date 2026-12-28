"use client";

import { useState } from "react";

import { Segmented } from "@/components/ui/segmented";
import { THEME_COOKIE, preferenceCookie, type Theme } from "@/lib/theme";

const CHOICES = [
  { value: "system", label: "Same as the device" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const;

// Light, dark, or whatever the device is set to. The choice applies at once
// and is kept on this device.
export function ThemeSwitch({ initial }: { initial: Theme }) {
  const [theme, setTheme] = useState(initial);

  function choose(next: Theme) {
    setTheme(next);
    document.cookie = preferenceCookie(
      THEME_COOKIE,
      next === "system" ? null : next,
    );

    if (next === "system") {
      document.documentElement.removeAttribute("data-theme");
    } else {
      document.documentElement.setAttribute("data-theme", next);
    }
  }

  return (
    <Segmented
      label="Appearance"
      options={CHOICES}
      value={theme}
      onChange={choose}
    />
  );
}
