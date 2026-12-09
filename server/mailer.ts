import nodemailer from "nodemailer";

/**
 * Server-side outbound mail (recruiter outreach). Mirrors the transport choice
 * used by job digests: Resend when configured, otherwise SMTP.
 */

export type MailChannel = "smtp" | "resend";

export type MailOutcome = {
  status: "sent" | "failed";
  channel: MailChannel;
  error?: string;
};

export type MailAttachment = {
  filename: string;
  content: Buffer | string;
  contentType?: string;
};

export type MailInput = {
  to: string;
  subject: string;
  text: string;
  html?: string;
  attachments?: MailAttachment[];
};

export function hasMailTransport(): boolean {
  return Boolean(
    process.env.RESEND_API_KEY ||
      (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS),
  );
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function textToHtml(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

function sender(): string {
  return (
    process.env.MAIL_FROM ||
    process.env.SMTP_FROM ||
    process.env.SMTP_USER ||
    "onboarding@resend.dev"
  );
}

export async function sendMail(input: MailInput): Promise<MailOutcome> {
  // Header-injection guard: subjects are single-line.
  const subject = input.subject.replace(/[\r\n]+/g, " ").trim().slice(0, 200);
  const html = input.html || textToHtml(input.text);
  const from = sender();

  if (process.env.RESEND_API_KEY) {
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from,
          to: [input.to],
          subject,
          text: input.text,
          html,
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) {
        const body = await res.text();
        return {
          status: "failed",
          channel: "resend",
          error: `Resend ${res.status}: ${body.slice(0, 300)}`,
        };
      }
      return { status: "sent", channel: "resend" };
    } catch (err) {
      return {
        status: "failed",
        channel: "resend",
        error: (err as Error).message.slice(0, 300),
      };
    }
  }

  if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
    const port = Number(process.env.SMTP_PORT || 587);
    try {
      const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port,
        secure: port === 465,
        auth: {
          user: process.env.SMTP_USER,
          pass: process.env.SMTP_PASS,
        },
        connectionTimeout: 15_000,
        greetingTimeout: 10_000,
        socketTimeout: 25_000,
      });
      await transporter.sendMail({
        from,
        to: input.to,
        subject,
        text: input.text,
        html,
      });
      return { status: "sent", channel: "smtp" };
    } catch (err) {
      return {
        status: "failed",
        channel: "smtp",
        error: (err as Error).message.slice(0, 300),
      };
    }
  }

  return {
    status: "failed",
    channel: "smtp",
    error:
      "Email is not configured. Set SMTP_HOST/SMTP_USER/SMTP_PASS or RESEND_API_KEY.",
  };
}
