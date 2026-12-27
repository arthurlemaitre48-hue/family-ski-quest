export const RAD = Math.PI / 180;

/** distance in km between [lat,lon] points */
export function km(a, b) {
  const x = (b[1] - a[1]) * RAD * Math.cos(((a[0] + b[0]) / 2) * RAD);
  const y = (b[0] - a[0]) * RAD;
  return Math.hypot(x, y) * 6371;
}

/** distance in km from point p to segment a-b */
export function segDist(p, a, b) {
  const c = Math.cos(p[0] * RAD);
  const ax = (a[1] - p[1]) * c, ay = a[0] - p[0];
  const dx = (b[1] - a[1]) * c, dy = b[0] - a[0];
  const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(ax + t * dx, ay + t * dy) * 111.2;
}

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
