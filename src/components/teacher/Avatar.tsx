import { cleanPhotoUrl } from "../photoSync";
import { initialOf } from "./shared";

export default function Avatar({
  name,
  photoUrl,
  size = "w-11 h-11"
}: {
  name: string;
  photoUrl?: string;
  size?: string;
}) {
  const photo = cleanPhotoUrl(photoUrl);
  return photo ? (
    <img
      src={photo}
      alt={name}
      className={`${size} rounded-full object-cover border-2 border-indigo-500/60 shrink-0`}
    />
  ) : (
    <div
      className={`${size} rounded-full bg-indigo-600/30 border border-indigo-500/40 flex items-center justify-center font-bold text-indigo-300 shrink-0`}
    >
      {initialOf(name)}
    </div>
  );
}
