const rawViteApiUrl =
  typeof import.meta !== "undefined"
    ? (import.meta as { env?: Record<string, unknown> }).env?.VITE_API_URL
    : undefined;

const API_BASE_URL = String(rawViteApiUrl || "")
  .trim()
  .replace(/\/+$/, "");

function resolveApiUrl(endpoint: string): string {
  if (/^https?:\/\//i.test(endpoint)) return endpoint;
  const cleanPath = endpoint.startsWith("/") ? endpoint : `/${endpoint}`;
  return API_BASE_URL ? `${API_BASE_URL}${cleanPath}` : cleanPath;
}

function getStoredAuthToken(): string {
  if (typeof window === "undefined") return "";
  return (
    localStorage.getItem("token") ||
    localStorage.getItem("edulectrical_token") ||
    localStorage.getItem("authToken") ||
    ""
  ).trim();
}

export async function apiFetch(endpoint: string, options: RequestInit = {}) {
  const token = getStoredAuthToken();
  const isFormData =
    typeof FormData !== "undefined" && options.body instanceof FormData;

  const headers: Record<string, string> = {
    ...(isFormData ? {} : { "Content-Type": "application/json" }),
    ...((options.headers as Record<string, string>) || {})
  };

  if (token && !headers["Authorization"]) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  try {
    const response = await fetch(resolveApiUrl(endpoint), {
      ...options,
      headers
    });

    const data = await response.json().catch(() => ({}));

    return {
      ok: response.ok,
      status: response.status,
      data
    };
  } catch (error) {
    console.error("🔥 API fetch network error:", error);
    return {
      ok: false,
      status: 500,
      data: {
        success: false,
        error: "Network error: Unable to connect to server."
      }
    };
  }
}