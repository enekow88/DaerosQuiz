import { useEffect, useRef } from 'react';
import { useT } from '../i18n';

// The signal hijacked: grey snow over the whole big screen as the intruder gets in (and out).
// Fine grain, dim and never a full flash: nothing that could upset anyone photosensitive.

export function Static({ text }: { text: boolean }) {
  const t = useT();
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current?.getContext('2d');
    if (!c) return;
    const { width: w, height: h } = c.canvas;
    const img = c.createImageData(w, h);
    const draw = () => {
      const band = Math.floor(((performance.now() / 1400) % 1.2) * h);
      for (let y = 0; y < h; y++) {
        const lift = y > band - 14 && y < band ? 28 : 0;
        for (let x = 0; x < w; x++) {
          const v = 22 + Math.random() * 120 + lift;
          const i = (y * w + x) * 4;
          img.data[i] = v;
          img.data[i + 1] = v;
          img.data[i + 2] = v + 8;
          img.data[i + 3] = 255;
        }
      }
      c.putImageData(img, 0, 0);
    };
    draw();
    const id = window.setInterval(draw, 60);
    return () => clearInterval(id);
  }, []);
  return (
    <div className="static">
      <canvas ref={ref} width={384} height={216} aria-hidden="true" />
      {text && (
        <p>
          <b>{t('static_title')}</b>
          <span>{t('static_sub')}</span>
        </p>
      )}
    </div>
  );
}
