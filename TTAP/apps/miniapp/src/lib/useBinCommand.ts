import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';

type State = { code: string; status: string; unconfirmed: boolean };

/** Chỉ đọc trạng thái. Không tự phát lại lệnh điều khiển ngăn thùng. */
export function useBinCommand<T extends State>(path: string, onWeighed?: (value: T) => void) {
  const [c, save] = useState<T | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const epoch = useRef(0);
  const inFlight = useRef(false);
  const callback = useRef(onWeighed);
  useEffect(() => { callback.current = onWeighed; }, [onWeighed]);
  const terminal = useRef(false);
  const setC = useCallback((value: T) => {
    epoch.current++;
    terminal.current = !['sent', 'opened'].includes(value.status);
    save(value);
    setErr(null);
    if (value.status === 'weighed') callback.current?.(value);
  }, []);
  const poll = useCallback(async () => {
    if (inFlight.current || terminal.current) return;
    inFlight.current = true;
    const seq = epoch.current;
    try {
      const data = await api<T>('GET', path);
      if (seq === epoch.current) setC(data);
    } catch (e: any) {
      if (seq === epoch.current) setErr(e.status === 0
        ? 'Mất kết nối. Đang kiểm tra lại lệnh cũ, không cần quét lại.' : e.message);
    } finally { inFlight.current = false; }
  }, [path, setC]);
  useEffect(() => {
    void poll();
    return () => { epoch.current++; };
  }, [poll]);
  useEffect(() => {
    if (c && !['sent', 'opened'].includes(c.status)) return;
    const timer = setInterval(poll, c?.unconfirmed || err ? 3000 : 1000);
    const resume = () => { if (!document.hidden) void poll(); };
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', resume);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', resume);
    };
  }, [poll, c?.status, c?.unconfirmed, err]);
  return { c, setC, err, setErr, poll };
}
