/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: "rgb(var(--bg-canvas) / <alpha-value>)",
        "surface-1": "rgb(var(--bg-surface-1) / <alpha-value>)",
        "surface-2": "rgb(var(--bg-surface-2) / <alpha-value>)",
        hairline: "var(--border-hairline)",
        "hairline-strong": "var(--border-strong)",
        ink: {
          primary: "rgb(var(--text-primary) / <alpha-value>)",
          secondary: "rgb(var(--text-secondary) / <alpha-value>)",
          muted: "rgb(var(--text-muted) / <alpha-value>)",
        },
        emerald: "rgb(var(--accent-primary) / <alpha-value>)",
        brass: "rgb(var(--accent-brass) / <alpha-value>)",
        status: {
          safe: "rgb(var(--status-safe) / <alpha-value>)",
          warn: "rgb(var(--status-warn) / <alpha-value>)",
          danger: "rgb(var(--status-danger) / <alpha-value>)",
        },
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', "system-ui", "sans-serif"],
        display: ['"Space Grotesk"', '"Plus Jakarta Sans"', "sans-serif"],
        mono: ['"JetBrains Mono"', "ui-monospace", "monospace"],
      },
    },
  },
  plugins: [],
};
