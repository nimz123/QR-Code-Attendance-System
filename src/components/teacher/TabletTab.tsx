import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Download, Tablet as TabletIcon } from "lucide-react";
import { apiFetch } from "../../lib/api";

interface Tablet {
  id: string;
  connectedAt: string;
  lastSeenAt: string | null;
}

const showTime = (value: string | null) =>
  value
    ? new Date(value).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })
    : "never";

export default function TabletTab() {
  const [tablets, setTablets] = useState<Tablet[] | null>(null);
  const [code, setCode] = useState<{ tabletId: string; qrImageUrl: string; expiresAt: string } | null>(
    null
  );
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const loadTablets = useCallback(async (): Promise<Tablet[] | null> => {
    const { ok, data } = await apiFetch("/api/teacher/tablets");
    if (!ok || !data?.success) {
      setError(data?.error || "Could not load your tablets.");
      return null;
    }
    setError("");
    setTablets(data.tablets);
    return data.tablets;
  }, []);

  useEffect(() => {
    loadTablets();
  }, [loadTablets]);

  // While a code is shown, look whether a tablet has scanned it
  useEffect(() => {
    if (!code) return;
    const timer = window.setInterval(async () => {
      const list = await loadTablets();
      if (list?.some((t) => t.id === code.tabletId)) {
        setCode(null);
        setMessage("The tablet is connected and shows your schedule.");
      } else if (new Date(code.expiresAt) < new Date()) {
        setCode(null);
        setMessage("The code expired. Show a new one to set up a tablet.");
      }
    }, 3000);
    return () => window.clearInterval(timer);
  }, [code, loadTablets]);

  const showCode = async () => {
    setMessage("");
    setLoading(true);
    const { ok, data } = await apiFetch("/api/teacher/tablets", { method: "POST", body: "{}" });
    setLoading(false);
    if (!ok || !data?.success) {
      setCode(null);
      setError(data?.error || "Could not make the QR code.");
      return;
    }
    setError("");
    setCode(data);
  };

  const disconnect = async (tablet: Tablet) => {
    if (!window.confirm("Disconnect this tablet? Students can no longer check in on it.")) return;
    const { ok, data } = await apiFetch(`/api/teacher/tablets/${tablet.id}`, { method: "DELETE" });
    if (!ok) {
      setError(data?.error || "Could not disconnect the tablet.");
      return;
    }
    setMessage("The tablet is disconnected.");
    await loadTablets();
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
      <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-4">
        <h2 className="text-base font-bold text-indigo-400 flex items-center gap-2">
          <TabletIcon size={18} />
          <span>Tablet Setup</span>
        </h2>
        <p className="text-slate-400 leading-relaxed">
          Scan this code with the check-in tablet. It then shows your subjects, sections and hours,
          and your students can check in on it. If the tablet was set up for another teacher, you
          replace them.
        </p>
        <button
          type="button"
          onClick={showCode}
          disabled={loading}
          className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold transition cursor-pointer"
        >
          {loading ? "Please wait..." : code ? "Show a New Code" : "Show Setup QR Code"}
        </button>

        {error && <p className="text-rose-400 font-bold">{error}</p>}
        {message && (
          <p className="text-emerald-400 font-bold flex items-center gap-1.5">
            <CheckCircle2 size={14} />
            <span>{message}</span>
          </p>
        )}

        {code && (
          <div className="p-6 bg-[#131b2e] border border-slate-700 rounded-2xl flex flex-col items-center space-y-4">
            <div className="bg-white p-4 rounded-2xl shadow-lg">
              <img src={code.qrImageUrl} alt="Tablet setup QR code" className="w-56 h-56 object-contain" />
            </div>
            <a
              href={code.qrImageUrl}
              download="tablet-setup-qr.png"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition"
            >
              <Download size={14} />
              <span>Download QR Code</span>
            </a>
            <p className="text-slate-400 text-center">
              Works for one tablet, until{" "}
              {new Date(code.expiresAt).toLocaleTimeString("en-US", { timeStyle: "short" })}. A
              downloaded code expires at the same time. Show it to the tablet only, not to students.
            </p>
          </div>
        )}
      </div>

      <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-4">
        <h2 className="text-base font-bold text-indigo-400">
          Connected Tablets ({tablets?.length ?? "..."})
        </h2>
        <p className="text-slate-400">Disconnect a tablet that you no longer use or do not know.</p>
        {tablets?.length === 0 && (
          <p className="text-slate-500 py-6 text-center">No tablet is set up for you.</p>
        )}
        {tablets?.map((tablet) => (
          <div
            key={tablet.id}
            className="bg-[#131b2e] border border-slate-700/60 rounded-xl p-4 flex items-center justify-between gap-3"
          >
            <div>
              <p className="font-bold text-white">Connected {showTime(tablet.connectedAt)}</p>
              <p className="text-slate-400">Last used {showTime(tablet.lastSeenAt)}</p>
            </div>
            <button
              type="button"
              onClick={() => disconnect(tablet)}
              className="px-3 py-1.5 rounded-xl bg-rose-500/10 text-rose-400 border border-rose-500/20 font-bold cursor-pointer"
            >
              Disconnect
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
