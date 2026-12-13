/** Hex colors that match the CSS variables in assets/css/main.css, for ECharts (which can't read CSS vars). */
export function chartColors(theme: 'dark' | 'light') {
  return theme === 'dark'
    ? { ink: '#e6e9ef', muted: '#848c9c', line: '#242933', surface: '#11141a', raised: '#191d25', brand: '#818cf8', gain: '#34d399', loss: '#f87171', warn: '#fbbf24', series: ['#818cf8', '#34d399', '#fbbf24', '#f472b6', '#38bdf8', '#a78bfa', '#fb923c'] }
    : { ink: '#111827', muted: '#646e7d', line: '#e2e5ea', surface: '#ffffff', raised: '#f0f2f5', brand: '#4f46e5', gain: '#059669', loss: '#dc2626', warn: '#d97706', series: ['#4f46e5', '#059669', '#d97706', '#db2777', '#0284c7', '#7c3aed', '#ea580c'] }
}
