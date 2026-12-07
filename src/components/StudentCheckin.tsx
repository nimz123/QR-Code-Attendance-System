import React, { useState, useRef, useEffect, useCallback } from "react";
import { AlertTriangle, CheckCircle2 } from "lucide-react";

interface StudentCheckInProps {
  token?: string;
  onLogout: () => void;
}

type CircleStatus = "idle" | "verifying" | "matched" | "mismatch";

async function analyzeCheckInFaceFrame(
  dataUrl: string
): Promise<{ ok: boolean; reason?: string }> {
  if (!dataUrl || typeof document === "undefined") {
    return { ok: false, reason: "No camera snapshot captured." };
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        if ((img.naturalWidth || 0) < 160 || (img.naturalHeight || 0) < 160) {
          resolve({
            ok: false,
            reason:
              "Image resolution is too low or blurry. Hold your face steady in focus and retake."
          });
          return;
        }

        const size = 96;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve({ ok: true });
          return;
        }

        ctx.drawImage(img, 0, 0, size, size);

        const start = Math.floor(size * 0.2);
        const span = Math.floor(size * 0.6);
        const rgba = ctx.getImageData(start, start, span, span).data;

        const gray = new Float32Array(span * span);
        let sumLuma = 0;
        let skinCount = 0;

        for (let p = 0, i = 0; i < rgba.length; i += 4, p++) {
          const r = rgba[i];
          const g = rgba[i + 1];
          const b = rgba[i + 2];
          const luma = 0.299 * r + 0.587 * g + 0.114 * b;
          gray[p] = luma;
          sumLuma += luma;

          const maxC = Math.max(r, g, b);
          const minC = Math.min(r, g, b);
          if (
            r > 50 &&
            g > 30 &&
            b > 18 &&
            r > b &&
            maxC - minC > 12 &&
            r - g > 6 &&
            r - g < 130
          ) {
            skinCount++;
          }
        }

        const totalPixels = span * span;
        const meanBrightness = sumLuma / totalPixels;

        let sumSqDiff = 0;
        let edgeScoreSum = 0;
        let edgeSamples = 0;

        for (let y = 0; y < span; y++) {
          for (let x = 0; x < span; x++) {
            const idx = y * span + x;
            const val = gray[idx];
            const diff = val - meanBrightness;
            sumSqDiff += diff * diff;

            if (x + 1 < span && y + 1 < span) {
              const gx = Math.abs(gray[idx + 1] - val);
              const gy = Math.abs(gray[idx + span] - val);
              edgeScoreSum += gx + gy;
              edgeSamples++;
            }
          }
        }

        const contrastStdDev = Math.sqrt(sumSqDiff / totalPixels);
        const sharpnessScore = edgeSamples > 0 ? edgeScoreSum / edgeSamples : 0;
        const skinRatio = skinCount / totalPixels;

        if (meanBrightness < 45) {
          resolve({
            ok: false,
            reason:
              "Lighting is too dark. Please move to a brighter area until your face is clearly visible."
          });
          return;
        }

        if (sharpnessScore < 7.5 || contrastStdDev < 14) {
          resolve({
            ok: false,
            reason:
              "Image is too blurry or lacks clear facial details. Hold steady in focus and retake."
          });
          return;
        }

        if (skinRatio < 0.14) {
          resolve({
            ok: false,
            reason:
              "No clear human face detected (object or background detected). Show your actual face clearly."
          });
          return;
        }

        resolve({ ok: true });
      } catch {
        resolve({ ok: true });
      }
    };
    img.onerror = () => {
      resolve({ ok: false, reason: "Invalid camera snapshot image." });
    };
    img.src = dataUrl;
  });
}

function normalizeVerificationError(rawError: unknown): string {
  const clean = String(rawError || "").trim();
  const lower = clean.toLowerCase();

  if (!clean) {
    return "Attendance verification failed.";
  }
  if (
    lower.includes("does not match") ||
    lower.includes("mismatch") ||
    lower.includes("not match")
  ) {
    return "Face does not match the registered student account.";
  }
  if (
    lower.includes("not registered") ||
    lower.includes("reset_required") ||
    lower.includes("no face")
  ) {
    return "Face is not registered yet. Please complete face registration first.";
  }
  return clean;
}

export default function StudentCheckIn({ token, onLogout }: StudentCheckInProps) {
  const [qrToken, setQrToken] = useState("");
  const [capturedPhoto, setCapturedPhoto] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [statusResult, setStatusResult] = useState("");
  const [circleStatus, setCircleStatus] = useState<CircleStatus>("idle");

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const getAuthToken = useCallback(() => {
    if (token) return token;
    if (typeof window === "undefined") return "";
    return (
      localStorage.getItem("token") ||
      localStorage.getItem("edulectrical_token") ||
      localStorage.getItem("authToken") ||
      ""
    ).trim();
  }, [token]);

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    if (!navigator?.mediaDevices?.getUserMedia) {
      setError("Camera API is not supported on this device or browser.");
      return;
    }

    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: "user" }, audio: false })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      })
      .catch((err) => {
        console.error("Webcam access error:", err);
        if (!cancelled) {
          setError("Could not access camera. Please allow camera permissions.");
        }
      });

    return () => {
      cancelled = true;
      stopCameraStream();
    };
  }, [stopCameraStream]);

  const capturePhoto = async () => {
    if (!videoRef.current || !canvasRef.current) return;
    const video = videoRef.current;
    const canvas = canvasRef.current;

    const rawW = video.videoWidth || 640;
    const rawH = video.videoHeight || 480;
    if (!rawW || !rawH) {
      setError("Camera is still initializing. Please wait a moment and try again.");
      return;
    }

    const maxWidth = 640;
    const scale = rawW > maxWidth ? maxWidth / rawW : 1;

    canvas.width = Math.max(1, Math.round(rawW * scale));
    canvas.height = Math.max(1, Math.round(rawH * scale));

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.75);

    setError("");
    setMessage("");
    setStatusResult("");
    setCircleStatus("idle");

    const frameCheck = await analyzeCheckInFaceFrame(dataUrl);
    if (!frameCheck.ok) {
      setCapturedPhoto(null);
      setCircleStatus("mismatch");
      setError(
        frameCheck.reason ||
          "Unclear, dark, or non-face snapshot detected. Please show a clear face in good lighting."
      );
      return;
    }

    setCapturedPhoto(dataUrl);
    setError("");
  };

  const persistLocalAttendanceRecord = (payload: {
    status?: string;
    sectionName?: string;
    type?: "In" | "Out";
  }) => {
    if (typeof window === "undefined") return;
    try {
      const now = new Date();
      const dateStr = now.toISOString().split("T")[0];
      const timeStr = now.toTimeString().slice(0, 5);
      const existingRaw = localStorage.getItem("student_attendance_records") || "[]";
      const existing = JSON.parse(existingRaw);
      const list = Array.isArray(existing) ? existing : [];

      const newEntry = {
        id: `att_${Date.now()}`,
        date: dateStr,
        time: timeStr,
        sectionName: payload.sectionName || "",
        type: payload.type || "In",
        status: payload.status || "Present"
      };

      localStorage.setItem(
        "student_attendance_records",
        JSON.stringify([newEntry, ...list])
      );
      window.dispatchEvent(new CustomEvent("student-attendance-updated", { detail: newEntry }));
      window.dispatchEvent(new Event("storage"));
    } catch {}
  };

  const handleSubmitAttendance = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setMessage("");
    setStatusResult("");

    if (!qrToken.trim()) {
      setError("Please enter or scan a valid QR token.");
      return;
    }

    if (!capturedPhoto) {
      setError("Please capture a clear live face photo for verification.");
      return;
    }

    setLoading(true);
    setCircleStatus("verifying");

    try {
      const frameCheck = await analyzeCheckInFaceFrame(capturedPhoto);
      if (!frameCheck.ok) {
        setCapturedPhoto(null);
        setCircleStatus("mismatch");
        setError(
          frameCheck.reason ||
            "Snapshot is dark, blurry, or does not show a clear face. Please retake."
        );
        return;
      }

      const authToken = getAuthToken();
      const headers: Record<string, string> = {
        "Content-Type": "application/json"
      };
      if (authToken) {
        headers["Authorization"] = `Bearer ${authToken}`;
      }

      const res = await fetch("/api/student/verify-attendance", {
        method: "POST",
        headers,
        body: JSON.stringify({
          qrToken: qrToken.trim(),
          capturedPhoto
        })
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok || !data?.success || data?.verified === false) {
        setCircleStatus("mismatch");
        setError(normalizeVerificationError(data?.error));
      } else {
        setCircleStatus("matched");
        const finalStatus = String(data?.status || "Present");
        setMessage(data?.message || "Attendance verified and logged!");
        setStatusResult(finalStatus);
        setQrToken("");
        setCapturedPhoto(null);
        persistLocalAttendanceRecord({
          status: finalStatus,
          sectionName: data?.sectionName || data?.section?.name || "",
          type: data?.type === "Out" ? "Out" : "In"
        });
      }
    } catch (err) {
      console.error("Verification error:", err);
      setCircleStatus("mismatch");
      setError("Network error while verifying attendance.");
    } finally {
      setLoading(false);
    }
  };

  const handleResetView = () => {
    setQrToken("");
    setCapturedPhoto(null);
    setMessage("");
    setError("");
    setStatusResult("");
    setCircleStatus("idle");
    onLogout();
  };

  const isVerifying = circleStatus === "verifying" || loading;
  const isGreen = isVerifying || circleStatus === "matched";

  return (
    <div className="min-h-screen bg-[#070b14] text-white p-4 md:p-6 space-y-6 max-w-2xl mx-auto">
      <div className="flex items-center justify-between bg-[#0d1322] border border-slate-800 rounded-2xl p-4 md:p-5">
        <div>
          <h1 className="text-lg md:text-xl font-bold">Student Attendance Portal</h1>
          <p className="text-xs md:text-sm text-slate-400">
            Scan QR code and verify your face to log attendance
          </p>
        </div>
        <button
          type="button"
          onClick={handleResetView}
          className="px-4 py-2 rounded-xl bg-rose-500/10 text-rose-400 border border-rose-500/20 hover:bg-rose-500/20 text-xs md:text-sm font-medium cursor-pointer"
        >
          Reset / Refresh
        </button>
      </div>

      {error && (
        <div className="text-xs text-amber-300 bg-amber-500/10 p-3.5 rounded-xl border border-rose-500/40 font-bold flex items-start gap-2.5">
          <AlertTriangle size={17} className="text-rose-400 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {message && (
        <div className="bg-emerald-500/10 border border-emerald-500/30 p-4 rounded-xl space-y-1">
          <p className="text-sm font-semibold text-emerald-400 flex items-center gap-2">
            <CheckCircle2 size={17} className="text-emerald-400 shrink-0" />
            <span>{message}</span>
          </p>
          {statusResult && (
            <span className="inline-block px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300 text-xs font-bold">
              Status: {statusResult}
            </span>
          )}
        </div>
      )}

      <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-5">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-indigo-400">
            📷 Live Verification &amp; Check-In
          </h2>
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border ${
              isGreen
                ? "bg-emerald-500/15 text-emerald-300 border-emerald-400/50"
                : circleStatus === "mismatch"
                ? "bg-rose-500/15 text-rose-300 border-rose-400/50"
                : "bg-slate-800 text-slate-300 border-slate-700"
            }`}
          >
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                isVerifying
                  ? "bg-emerald-400 animate-ping"
                  : isGreen
                  ? "bg-emerald-400 shadow-[0_0_8px_#34d399]"
                  : circleStatus === "mismatch"
                  ? "bg-rose-400"
                  : "bg-slate-500"
              }`}
            />
            {isVerifying
              ? "Verifying..."
              : circleStatus === "matched"
              ? "Green Verified"
              : circleStatus === "mismatch"
              ? "Not Matched"
              : "Standby"}
          </span>
        </div>

        <form onSubmit={handleSubmitAttendance} className="space-y-4">
          <div>
            <label className="text-xs text-slate-400 block mb-1">QR Session Token</label>
            <input
              type="text"
              placeholder="Paste or input session QR token here..."
              value={qrToken}
              onChange={(e) => setQrToken(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl bg-[#131b2e] border border-slate-700 text-sm focus:outline-none focus:border-indigo-500"
              required
            />
          </div>

          <div className="space-y-3">
            <label className="text-xs text-slate-400 block">
              Camera Capture (Face Verification)
            </label>

            <div className="flex flex-col items-center py-2 space-y-2">
              <div
                className={`relative w-64 h-64 rounded-full p-2 flex items-center justify-center transition-all duration-300 ${
                  isVerifying
                    ? "shadow-[0_0_32px_rgba(16,185,129,0.75)]"
                    : circleStatus === "matched"
                    ? "bg-emerald-500 ring-4 ring-emerald-400/40 shadow-[0_0_28px_rgba(16,185,129,0.65)]"
                    : circleStatus === "mismatch"
                    ? "bg-rose-500 ring-4 ring-rose-400/40 shadow-[0_0_24px_rgba(244,63,94,0.55)]"
                    : "bg-indigo-500 shadow-xl"
                }`}
              >
                {isVerifying && (
                  <div
                    style={{
                      backgroundImage:
                        "conic-gradient(from 0deg, #10b981 0deg 140deg, rgba(16, 185, 129, 0.14) 140deg 360deg)"
                    }}
                    className="absolute inset-0 rounded-full animate-spin"
                  />
                )}

                <div className="relative z-10 w-full h-full rounded-full overflow-hidden bg-black flex items-center justify-center">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="w-full h-full object-cover rounded-full"
                  />
                  <canvas ref={canvasRef} className="hidden" />
                </div>
              </div>

              {isVerifying && (
                <span className="px-3 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/50 text-emerald-300 text-[11px] font-bold">
                  Verifying Face...
                </span>
              )}
              {!isVerifying && circleStatus === "matched" && (
                <span className="px-3 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/50 text-emerald-300 text-[11px] font-bold">
                  Face Matched ✓
                </span>
              )}
              {!isVerifying && circleStatus === "mismatch" && (
                <span className="px-3 py-1 rounded-full bg-rose-500/20 border border-rose-400/50 text-rose-300 text-[11px] font-bold">
                  Face Does Not Match
                </span>
              )}
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={capturePhoto}
                className="flex-1 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-indigo-300 text-xs font-medium transition border border-slate-700 cursor-pointer"
              >
                📸 {capturedPhoto ? "Retake Snapshot" : "Capture Snapshot"}
              </button>
              {capturedPhoto && (
                <button
                  type="button"
                  onClick={() => {
                    setCapturedPhoto(null);
                    setCircleStatus("idle");
                  }}
                  className="px-3 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 text-xs font-medium transition border border-rose-500/20 cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          {capturedPhoto && (
            <div className="space-y-2">
              <p className="text-xs text-slate-400">Captured Snapshot Preview:</p>
              <img
                src={capturedPhoto}
                alt="Snapshot Preview"
                className="w-32 h-24 rounded-xl object-cover border border-emerald-500/40"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={loading || !capturedPhoto}
            className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-sm font-medium transition disabled:opacity-50 cursor-pointer"
          >
            {loading ? "Verifying Attendance..." : "Verify & Submit Attendance"}
          </button>
        </form>
      </div>
    </div>
  );
}