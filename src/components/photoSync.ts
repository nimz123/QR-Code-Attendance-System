export function cleanPhotoUrl(val: unknown): string {
  try {
    if (typeof val !== "string") return "";
    const s = val.trim().replace(/^"+|"+$/g, "");
    if (!s || s.toLowerCase().includes("text/html")) return "";
    if (
      s.startsWith("data:image") ||
      s.startsWith("http://") ||
      s.startsWith("https://") ||
      s.startsWith("blob:") ||
      s.startsWith("/")
    ) {
      return s;
    }
    return "";
  } catch {
    return "";
  }
}

export function compressImageFile(file: File, size = 180, quality = 0.55): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const raw = typeof reader.result === "string" ? reader.result : "";
      if (!raw) return reject(new Error("Empty image data"));

      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement("canvas");
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext("2d");
          if (!ctx) return resolve(raw);

          const minSide = Math.min(img.width, img.height);
          const sx = Math.max(0, (img.width - minSide) / 2);
          const sy = Math.max(0, (img.height - minSide) / 2);
          ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
          resolve(canvas.toDataURL("image/jpeg", quality) || raw);
        } catch {
          resolve(raw);
        }
      };
      img.onerror = () => resolve(raw);
      img.src = raw;
    };
    reader.onerror = () => reject(new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}

// The server sends the current photo with each person
export function teacherPhoto(teacher?: any): string {
  return cleanPhotoUrl(teacher?.photoUrl) || cleanPhotoUrl(teacher?.photo);
}

export function studentPhoto(student?: any): string {
  return cleanPhotoUrl(student?.photoUrl);
}
