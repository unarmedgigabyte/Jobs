import type { Config } from "tailwindcss";

// Design tokens for "FlowFRU" — a full sky-blue palette, replacing the
// earlier amber/pink accent scheme. `sky` is the one accent color used
// everywhere (buttons, badges, focus states, the match dial) — same
// two-shade pattern as before (DEFAULT for fills paired with dark text,
// `deep` for anywhere the color needs to BE the text/stroke and needs
// real contrast against white).
const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: "#FFFFFF",
        surface: "#FFFFFF",
        "surface-raised": "#F2F8FD",
        ink: "#101826",
        slate: "#5B6B7C",
        line: "#E2EBF3",
        sky: {
          DEFAULT: "#2E8FE0",
          soft: "#E3F1FD",
          deep: "#1D5FA3",
        },
      },
      fontFamily: {
        display: [
          "var(--font-space-grotesk)",
          "var(--font-plus-jakarta)",
          "system-ui",
          "sans-serif",
        ],
        sans: ["var(--font-plus-jakarta)", "system-ui", "sans-serif"],
      },
      boxShadow: {
        tactile: "0 1px 0 0 rgba(16, 24, 38, 0.06)",
      },
      borderRadius: {
        sm: "6px",
        md: "10px",
      },
    },
  },
  plugins: [],
};

export default config;
