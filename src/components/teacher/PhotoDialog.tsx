import { useState } from "react";
import { X } from "lucide-react";
import { cleanPhotoUrl } from "../photoSync";
import type { AttendanceRecord } from "./shared";
import { formatTime } from '../../lib/dates';

export interface PhotoComparison {
  record: AttendanceRecord;
  profilePhoto?: string;
}

function LargePhoto({ label, url }: { label: string; url?: string }) {
  const [failed, setFailed] = useState(false);
  const photo = cleanPhotoUrl(url);
  return (
    <figure className="flex-1 min-w-0 space-y-2 text-center">
      {photo && !failed ? (
        <img
          src={photo}
          alt={`${label} photo`}
          onError={() => setFailed(true)}
          className="w-full h-[35vh] sm:h-[65vh] object-contain rounded-xl bg-black"
        />
      ) : (
        <div className="w-full h-[35vh] sm:h-[65vh] rounded-xl bg-[#131b2e] flex items-center justify-center text-slate-400">
          {failed ? "The photo could not be loaded" : "No photo"}
        </div>
      )}
      <figcaption className="font-bold text-slate-300">{label}</figcaption>
    </figure>
  );
}

// The check-in photo beside the profile photo, uncropped. Escape also closes it.
export default function PhotoDialog({
  photos: { record, profilePhoto },
  onClose
}: {
  photos: PhotoComparison;
  onClose: () => void;
}) {
  const name = record.student?.name || "Student";
  return (
    <dialog
      ref={(el) => {
        if (el && !el.open) el.showModal();
      }}
      aria-label={`Photos of ${name}`}
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && onClose()}
      className="m-auto w-[calc(100%-2rem)] max-w-5xl rounded-2xl bg-[#0d1322] border border-slate-700 text-xs text-white backdrop:bg-black/80"
    >
      <div className="p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-sm font-bold">{name}</p>
            <p className="text-slate-400">
              Time {record.type} on {record.date} at {formatTime(record.time)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close photos"
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>
        <div className="flex flex-col sm:flex-row gap-4">
          <LargePhoto label="Check-in" url={record.photoUrl} />
          <LargePhoto label="Profile" url={profilePhoto} />
        </div>
      </div>
    </dialog>
  );
}
