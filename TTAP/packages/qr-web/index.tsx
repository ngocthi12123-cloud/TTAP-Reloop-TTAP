import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import jsQR from 'jsqr';
import './reader.css';

type Result = { code: string };
type Props = { title: string; hint?: string; finish: (data?: string) => void };

// Chỉ giải mã trên thiết bị. Không tải khung hình hay tệp của người dùng lên máy chủ.
function decode(source: HTMLVideoElement | HTMLImageElement) {
  const [w, h] = source instanceof HTMLVideoElement
    ? [source.videoWidth, source.videoHeight] : [source.naturalWidth, source.naturalHeight];
  if (!w || !h) return '';
  const scale = Math.min(1, 1050 / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return jsQR(pixels.data, pixels.width, pixels.height, { inversionAttempts: 'dontInvert' })?.data.trim() ?? '';
}

function Reader({ title, hint, finish }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const camera = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  useEffect(() => {
    dialog.current?.showModal();
    let closed = false, stream: MediaStream | undefined, timer: number | undefined;
    const stop = () => stream?.getTracks().forEach(t => t.stop());
    const read = () => {
      if (closed || !camera.current) return;
      let value = '';
      try { value = decode(camera.current); }
      catch { stop(); setReady(false); setError('Không đọc được camera. Hãy chọn ảnh QR bên dưới.'); return; }
      if (value) { finish(value); return; }
      timer = window.setTimeout(read, 240);
    };
    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' } } });
        if (closed || !camera.current) { stop(); return; }
        camera.current.srcObject = stream;
        await camera.current.play();
        if (!closed) { setReady(true); read(); }
      } catch {
        stop();
        if (!closed) setError('Không mở được camera. Cấp quyền trên HTTPS hoặc localhost, hoặc chọn ảnh QR bên dưới.');
      }
    }
    start();
    return () => { closed = true; window.clearTimeout(timer); stop(); };
  }, [finish]);
  async function readFile(file: File) {
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const data = decode(image);
      if (!data) throw new Error();
      finish(data);
    } catch { setError('Chưa đọc được mã. Hãy chọn ảnh rõ nét, chỉ chứa một mã QR và đủ viền trắng.'); }
    finally { URL.revokeObjectURL(url); }
  }
  return (
    <dialog ref={dialog} className="qr-reader" aria-label={title} onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }} onCancel={(event) => { event.preventDefault(); finish(); }}>
      <div className="row between"><b>{title}</b><button className="btn btn-ghost qr-close" aria-label="Đóng máy quét" onClick={() => finish()}>Đóng</button></div>
      <div className="qr-window">
        <video muted playsInline ref={camera} />
        {!ready && <span>{error ? 'Chọn ảnh để quét' : 'Đang mở camera…'}</span>}
      </div>
      <p className="small muted">{hint || 'Đưa một mã vào giữa khung hình.'}</p>
      {error && <p role="alert" className="error-text">{error}</p>}
      <label className="btn btn-green qr-file">Chọn ảnh QR
        <input type="file" aria-label="Chọn ảnh QR" accept="image/*" onChange={event => {
          const f = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (f) void readFile(f);
        }} />
      </label>
      <p className="xs muted">Ảnh chỉ được đọc trên thiết bị của bạn.</p>
    </dialog>
  );
}

let active = false;
export function scanWeb(title: string, hint?: string): Promise<Result> {
  if (active) return Promise.reject(new Error('Máy quét đang hoạt động.'));
  active = true;
  return new Promise((resolve, reject) => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    let done = false;
    function finish(data?: string) {
      if (done) return;
      done = true;
      active = false;
      root.unmount();
      container.remove();
      if (data) resolve({ code: data });
      else reject(Object.assign(new Error('Đã hủy quét'), { code: 'cancelled' }));
    }
    root.render(<Reader title={title} hint={hint} finish={finish} />);
  });
}
