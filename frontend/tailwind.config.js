/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        ink: { DEFAULT: '#14202e', soft: '#3d4b5c', mute: '#6b7a8c' },
        canvas: '#f3f5f8',
        line: '#dde3ea',
        accent: { DEFAULT: '#0b5cad', soft: '#e5eff9', dark: '#08407a' },
        ok: '#1f7a4d', warn: '#9a6700', bad: '#b4322a',
      },
      fontFamily: {
        sans: ['ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'Helvetica Neue', 'Arial', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'Liberation Mono', 'monospace'],
      },
    },
  },
  plugins: [],
}
