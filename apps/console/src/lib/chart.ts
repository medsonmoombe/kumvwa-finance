import Chart from 'chart.js/auto';

/**
 * Chart.js is only needed by the four pages that draw charts, so its defaults
 * (and the library itself) are imported here as a side effect by those pages —
 * not from `main.tsx`, where it would sit in the initial bundle every sign-in
 * downloads before the dashboard even mounts.
 */
Chart.defaults.font.family = 'Inter, sans-serif';
Chart.defaults.font.size = 10.5;
Chart.defaults.color = '#7A8194';
Chart.defaults.plugins.tooltip.backgroundColor = '#0F1115';
Chart.defaults.plugins.tooltip.cornerRadius = 3;
Chart.defaults.plugins.tooltip.padding = 8;

export {};
