export const system = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif';
const mono = 'ui-monospace, SFMono-Regular, Consolas, monospace';

function font(size, options) {
  return `${options.weight || 500} ${size}px ${options.mono ? mono : system}`;
}

export function measure(ctx, value, size, options = {}) {
  ctx.save();
  ctx.font = font(size, options);
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${options.tracking || 0}px`;
  const width = ctx.measureText(value).width;
  ctx.restore();
  return width;
}

export function rect(ctx, x, y, w, h, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

export function dot(ctx, x, y, r, color) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

export function text(ctx, value, x, y, size, color, options = {}) {
  ctx.font = font(size, options);
  ctx.fillStyle = color;
  ctx.textAlign = options.align || 'left';
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${options.tracking || 0}px`;
  ctx.fillText(value, x, y);
}

export function rule(ctx, x1, y, x2, color) {
  ctx.beginPath();
  ctx.moveTo(x1, y + .5);
  ctx.lineTo(x2, y + .5);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.stroke();
}

export function gradient(ctx, w, h, colors) {
  const fill = ctx.createLinearGradient(0, 0, w, h);
  for (const [offset, color] of colors) fill.addColorStop(offset, color);
  return fill;
}
