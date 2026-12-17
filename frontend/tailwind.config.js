/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"IBM Plex Sans"', 'system-ui', 'sans-serif'],
        display: ['"IBM Plex Serif"', 'Georgia', 'serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      colors: {
        canvas: '#eeeade',
        surface: '#fbf9f1',
        paper: '#f3f0e5',
        ink: {
          DEFAULT: '#17251f',
          soft: '#34443c',
          muted: '#55645c',
          faint: '#65746b',
        },
        line: {
          DEFAULT: '#d9d5c6',
          strong: '#bdb8a5',
        },
        brand: {
          50: '#edf3ee',
          100: '#d9e7dd',
          200: '#b6d1c1',
          300: '#88b29e',
          400: '#588f78',
          500: '#34725d',
          600: '#215b49',
          700: '#18493b',
          800: '#123a30',
          900: '#0e2f27',
          950: '#071c17',
        },
        confirmed: '#1f6b4f',
        inferred: '#8a6418',
        review: '#a6541b',
        critical: '#a62b24',
        info: '#295a78',
      },
      boxShadow: {
        card: 'none',
        lift: 'none',
        drawer: 'none',
      },
      borderRadius: {
        card: '2px',
      },
      gridTemplateColumns: {
        20: 'repeat(20, minmax(0, 1fr))',
      },
      keyframes: {
        'fade-up': {
          from: { opacity: '0', transform: 'translateY(6px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        'slide-in': {
          from: { transform: 'translateX(24px)', opacity: '0' },
          to: { transform: 'translateX(0)', opacity: '1' },
        },
        shimmer: {
          '100%': { transform: 'translateX(100%)' },
        },
      },
      animation: {
        'fade-up': 'fade-up 180ms ease-out both',
        'slide-in': 'slide-in 220ms ease-out both',
      },
    },
  },
  plugins: [],
};
