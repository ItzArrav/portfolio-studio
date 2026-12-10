const API_KEY =
  process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "";
const MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";

export function hasGemini(): boolean {
  return Boolean(API_KEY);
}

/**
 * Direct Google AI Studio Gemini call. This is separate from OpenRouter so a
 * free Gemini API key can be used even when OpenRouter credits are exhausted.
 */
export async function geminiJson(
  system: string,
  user: string,
): Promise<unknown> {
  if (!API_KEY) throw new Error("GEMINI_API_KEY is not configured.");
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      MODEL,
    )}:generateContent?key=${encodeURIComponent(API_KEY)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: user }] }],
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 8192,
          responseMimeType: "application/json",
        },
      }),
      signal: AbortSignal.timeout(120_000),
    },
  );
  const text = await res.text();
  if (!res.ok) {
    let detail = text.slice(0, 240);
    try {
      detail = JSON.parse(text)?.error?.message || detail;
    } catch {
      /* keep text */
    }
    throw new Error(`Gemini ${res.status}: ${detail}`);
  }
  const data = JSON.parse(text) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
      finishReason?: string;
    }>;
  };
  const content = (data.candidates?.[0]?.content?.parts || [])
    .map((part) => String(part.text || ""))
    .join("");
  if (!content.trim()) throw new Error("Gemini returned no content.");
  const start = content.indexOf("{");
  const end = content.lastIndexOf("}");
  return JSON.parse(start >= 0 && end > start ? content.slice(start, end + 1) : content);
}
