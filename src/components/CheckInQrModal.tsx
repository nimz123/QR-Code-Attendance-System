import { useEffect, useState } from 'react';
import { Download, LoaderCircle, X } from 'lucide-react';
import { apiFetch } from '../lib/api';

// The student's own code for the check-in tablet. A new one every minute; each works for two.
export default function CheckInQrModal({
  studentName,
  onClose
}: {
  studentName: string;
  onClose: () => void;
}) {
  const [qrImageUrl, setQrImageUrl] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const load = async () => {
      const { ok, data } = await apiFetch('/api/student/checkin-qr');
      if (!active) return;
      setQrImageUrl(ok && data?.success ? data.qrImageUrl : '');
      setError(ok && data?.success ? '' : data?.error || 'Could not load your QR code.');
    };
    // A phone that was locked shows an old code until it is loaded again
    const loadIfVisible = () => {
      if (document.visibilityState === 'visible') load();
    };
    load();
    const timer = window.setInterval(loadIfVisible, 60000);
    document.addEventListener('visibilitychange', loadIfVisible);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', loadIfVisible);
    };
  }, []);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-slate-900 border border-slate-700 rounded-3xl p-6 max-w-sm w-full text-center space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-black text-white">My Check-in QR</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="text-slate-400 hover:text-white cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>
        {error ? (
          <p className="text-xs text-rose-400 font-bold py-8">{error}</p>
        ) : qrImageUrl ? (
          <div className="bg-white p-4 rounded-2xl w-fit mx-auto">
            <img src={qrImageUrl} alt="My check-in QR code" className="w-60 h-60 object-contain" />
          </div>
        ) : (
          <LoaderCircle size={24} className="animate-spin text-slate-400 mx-auto my-16" />
        )}
        <p className="text-sm font-bold text-indigo-300">{studentName}</p>
        {qrImageUrl && (
          <a
            href={qrImageUrl}
            download="my-check-in-qr.png"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition"
          >
            <Download size={14} />
            <span>Download QR Code</span>
          </a>
        )}
        <p className="text-xs text-slate-400">
          Show this code to the check-in tablet in your classroom, then take your photo. It changes
          every minute. A downloaded code stops working within 2 minutes, so download a new one each time.
        </p>
      </div>
    </div>
  );
}
