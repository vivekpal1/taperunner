import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: ["class"],
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        profit: "#10b981",
        liquidation: "#ef4444",
        pit: "#0a0a0a",
        panel: "#101214",
        line: "#24282d",
        amber: "#f59e0b",
      },
      fontFamily: {
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "monospace"],
        sans: ["var(--font-sans)", "Inter", "system-ui", "sans-serif"],
      },
      boxShadow: {
        glow: "0 0 24px rgba(16,185,129,.18)",
        danger: "0 0 24px rgba(239,68,68,.2)",
      },
      keyframes: {
        pulseBorder: {
          "0%,100%": { borderColor: "rgba(16,185,129,.25)" },
          "50%": { borderColor: "rgba(16,185,129,.75)" },
        },
        scan: {
          "0%": { transform: "translateX(-100%)" },
          "100%": { transform: "translateX(100%)" },
        },
      },
      animation: {
        pulseBorder: "pulseBorder 1.2s ease-in-out infinite",
        scan: "scan 3.8s linear infinite",
      },
    },
  },
  plugins: [],
};

export default config;
