import nodemailer from "nodemailer";
import type { CollaboratorRole, InviteLocale } from "../shared/schema.js";
import { escapeHtml } from "../shared/utils.js";
import { readDecktronEnv } from "./env.js";

export type MailProvider = "resend" | "smtp" | "none";

export interface MailStatus {
  configured: boolean;
  provider: MailProvider;
  from: string;
}

export interface RenderInviteEmailParams {
  locale: InviteLocale;
  role: CollaboratorRole;
  inviterName: string;
  recipientEmail: string;
  recipientName?: string;
  deckTitle: string;
  deckSubtitle?: string;
  slideCount: number;
  visibility?: string;
  inviteUrl: string;
  personalMessage?: string;
  expiresInDays?: number;
  hostLabel?: string;
}

export interface RenderedInviteEmail {
  subject: string;
  html: string;
  text: string;
}

export interface SendMailResult {
  sent: boolean;
  provider: MailProvider;
  error?: string;
  messageId?: string;
}

export function getMailStatus(): MailStatus {
  const defaultHost = (() => {
    try {
      const u = new URL(readDecktronEnv("PUBLIC_URL") || "https://slides.example.com");
      return u.hostname;
    } catch {
      return "localhost";
    }
  })();
  const from =
    process.env.MAIL_FROM?.trim() ||
    `Decktron <noreply@${defaultHost === "localhost" ? "slides.example.com" : defaultHost}>`;

  if (process.env.RESEND_API_KEY?.trim()) {
    return { configured: true, provider: "resend", from };
  }
  if (process.env.SMTP_HOST?.trim()) {
    return { configured: true, provider: "smtp", from };
  }
  return { configured: false, provider: "none", from };
}

export function renderInviteEmail(params: RenderInviteEmailParams): RenderedInviteEmail {
  const {
    locale,
    role,
    inviterName,
    recipientEmail,
    recipientName,
    deckTitle,
    deckSubtitle,
    slideCount,
    inviteUrl,
    personalMessage,
    expiresInDays = 14,
  } = params;

  const isDe = locale === "de";
  const isEditor = role === "editor";
  const hostLabel =
    params.hostLabel ||
    (() => {
      try {
        return new URL(inviteUrl).host;
      } catch {
        return "slides.example.com";
      }
    })();

  // Without a name the greeting stays neutral: the address' local part ("anna.mueller",
  // or "colleague" in the preview) reads like a mistake in a personal invitation.
  const greetingName = recipientName?.trim();
  const hello = isDe
    ? greetingName ? `Hallo ${greetingName},` : "Hallo,"
    : greetingName ? `Hi ${greetingName},` : "Hi,";
  const cleanInviter = inviterName.trim() || "Admin";
  const cleanDeck = deckTitle.trim();
  const cleanMsg = (personalMessage ?? "").trim();

  const subject = isDe
    ? isEditor
      ? `${cleanInviter} hat dich zur Bearbeitung von „${cleanDeck}“ eingeladen`
      : `${cleanInviter} hat dich zum Review von „${cleanDeck}“ eingeladen`
    : isEditor
      ? `${cleanInviter} invited you to collaborate on "${cleanDeck}"`
      : `${cleanInviter} invited you to review "${cleanDeck}"`;

  const kicker = isDe ? "Einladung zur Zusammenarbeit" : "Deck Invitation";
  const headline = isDe
    ? isEditor
      ? `${cleanInviter} lädt dich zum Co-Editing ein`
      : `${cleanInviter} bittet um dein Feedback`
    : isEditor
      ? `${cleanInviter} invited you to co-edit`
      : `${cleanInviter} invited you to review`;

  const lead = isDe
    ? isEditor
      ? `${hello} du hast direkten Zugang zu dieser Präsentation erhalten — inklusive Live-Präsenz im Studio, parallelem Arbeiten pro Folie und Pin-Kommentaren.`
      : `${hello} du hast direkten Review-Zugang zu dieser Präsentation erhalten — schau dir die Folien live an und setze Pin-Kommentare direkt auf Elemente.`
    : isEditor
      ? `${hello} you have direct access to co-edit this presentation — with live presence in the studio, conflict-free per-slide editing, and element-pinned comments.`
      : `${hello} you have direct review access to this presentation — view the slides live and pin feedback comments directly on any element.`;

  const roleBadge = isDe
    ? isEditor
      ? "Editor · Folien live bearbeiten"
      : "Reviewer · Ansehen &amp; Kommentieren"
    : isEditor
      ? "Editor · Live Studio Editing"
      : "Reviewer · View &amp; Comment";

  const roleBadgePlain = isDe
    ? isEditor
      ? "Editor · Folien live bearbeiten"
      : "Reviewer · Ansehen & Kommentieren"
    : isEditor
      ? "Editor · Live Studio Editing"
      : "Reviewer · View & Comment";

  const roleBg = isEditor ? "#E0F2FE" : "#FAE8FF";
  const roleColor = isEditor ? "#0369A1" : "#86198F";
  const roleBorder = isEditor ? "#7DD3FC" : "#F0ABFC";

  const slideLabel = isDe
    ? `${slideCount} ${slideCount === 1 ? "Folie" : "Folien"} · Von ${cleanInviter}`
    : `${slideCount} ${slideCount === 1 ? "slide" : "slides"} · From ${cleanInviter}`;

  const ctaLabel = isDe
    ? isEditor
      ? "Präsentation im Studio öffnen →"
      : "Präsentation & Pins öffnen →"
    : isEditor
      ? "Open Presentation in Studio →"
      : "Open Presentation & Pins →";

  const ctaMeta = isDe
    ? `Persönlicher Magic-Link · ${expiresInDays} Tage gültig`
    : `Personal magic link · Valid for ${expiresInDays} days`;

  const perks = isDe
    ? isEditor
      ? ["Kein Account nötig", "Parallele Live-Bearbeitung", "Direkte Pin-Kommentare"]
      : ["Kein Account nötig", "Folien live ansehen", "Feedback direkt an Elemente pinnen"]
    : isEditor
      ? ["No account required", "Parallel live editing", "Element-pinned comments"]
      : ["No account required", "Live presentation view", "Pin comments onto elements"];

  const fallbackLabel = isDe
    ? "Falls der Button im Mail-Client blockiert wird, öffne diesen persönlichen Link direkt im Browser:"
    : "If the button does not work in your email client, open this personal link directly in your browser:";

  const footerNote = isDe
    ? `Gesendet über Decktron (${hostLabel}) an ${recipientEmail}.`
    : `Sent via Decktron (${hostLabel}) to ${recipientEmail}.`;

  const textLines = [
    subject,
    "",
    lead,
    ...(cleanMsg ? ["", `"${cleanMsg}" — ${cleanInviter}`] : []),
    "",
    `${cleanDeck}${deckSubtitle ? ` — ${deckSubtitle}` : ""}`,
    `${slideLabel} | ${roleBadgePlain}`,
    "",
    `${isDe ? "Link öffnen" : "Open link"}: ${inviteUrl}`,
    `(${ctaMeta})`,
    "",
    footerNote,
  ];
  const text = textLines.join("\n");

  const safeHrefUrl = inviteUrl;
  const html = `<!DOCTYPE html>
<html lang="${locale}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="light dark">
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#EEF2F7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0F172A;-webkit-font-smoothing:antialiased;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#EEF2F7;padding:28px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;width:100%;background-color:#FFFFFF;border:1px solid #DCE3EE;border-radius:14px;overflow:hidden;box-shadow:0 12px 32px -14px rgba(15,23,42,0.16);">
          <tr>
            <td style="background:linear-gradient(135deg,#0B1830 0%,#12284C 100%);background-color:#0B1830;padding:18px 26px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td style="color:#FFFFFF;font-size:16px;font-weight:800;letter-spacing:-0.02em;">
                    Decktron
                  </td>
                  <td align="right" style="color:#89D0E3;font-size:12px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;">
                    ${escapeHtml(hostLabel)}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:26px;">
              <p style="margin:0 0 6px;font-size:11px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;color:#0284C7;">
                ${escapeHtml(kicker)}
              </p>
              <h1 style="margin:0 0 10px;font-size:22px;line-height:1.25;font-weight:800;letter-spacing:-0.02em;color:#0F172A;">
                ${escapeHtml(headline)}
              </h1>
              <p style="margin:0 0 18px;font-size:14.5px;line-height:1.55;color:#475569;">
                ${escapeHtml(lead)}
              </p>
              ${
                cleanMsg
                  ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px;">
                <tr>
                  <td style="padding:12px 15px;background-color:#F8FAFC;border-left:3px solid #0284C7;border-radius:0 8px 8px 0;font-size:13.5px;line-height:1.5;color:#334155;font-style:italic;">
                    &ldquo;${escapeHtml(cleanMsg)}&rdquo;
                  </td>
                </tr>
              </table>`
                  : ""
              }
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 22px;background-color:#F8FAFC;border:1px solid #E2E8F0;border-radius:12px;">
                <tr>
                  <td style="padding:14px 16px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td width="152" valign="middle" style="width:152px;padding-right:14px;">
                          <div style="background:radial-gradient(circle at 80% 15%,rgba(46,96,196,0.5),transparent 65%),#0C1E3C;background-color:#0C1E3C;border-radius:8px;padding:12px 14px;color:#FFFFFF;border:1px solid #1E3A5F;">
                            <div style="font-size:8px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:#89D0E3;margin-bottom:4px;">DECKTRON</div>
                            <div style="font-size:13px;font-weight:800;line-height:1.2;color:#FFFFFF;">${escapeHtml(cleanDeck.slice(0, 36))}</div>
                          </div>
                        </td>
                        <td valign="middle">
                          <span style="display:inline-block;padding:3px 9px;border-radius:999px;font-size:11px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;background-color:${roleBg};color:${roleColor};border:1px solid ${roleBorder};margin-bottom:6px;">
                            ${roleBadge}
                          </span>
                          <div style="font-size:15px;font-weight:800;color:#0F172A;margin:0 0 3px;">
                            ${escapeHtml(cleanDeck)}
                          </div>
                          ${
                            deckSubtitle
                              ? `<div style="font-size:12.5px;color:#475569;margin:0 0 4px;">${escapeHtml(deckSubtitle.slice(0, 110))}</div>`
                              : ""
                          }
                          <div style="font-size:12px;color:#64748B;">
                            ${escapeHtml(slideLabel)}
                          </div>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>

              <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px;">
                <tr>
                  <td style="border-radius:9px;background-color:#0284C7;">
                    <a href="${escapeHtml(safeHrefUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 22px;font-size:14px;font-weight:700;color:#FFFFFF;text-decoration:none;border-radius:9px;">
                      ${escapeHtml(ctaLabel)}
                    </a>
                  </td>
                  <td style="padding-left:14px;font-size:12px;color:#64748B;">
                    ${escapeHtml(ctaMeta)}
                  </td>
                </tr>
              </table>

              <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px;">
                <tr>
                  ${perks
                    .map(
                      (p) =>
                        `<td style="padding-right:6px;"><span style="display:inline-block;padding:4px 9px;border-radius:6px;background-color:#F1F5F9;color:#334155;font-size:11px;font-weight:600;">${escapeHtml(p)}</span></td>`,
                    )
                    .join("")}
                </tr>
              </table>

              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid #E2E8F0;padding-top:14px;">
                <tr>
                  <td style="font-size:11.5px;line-height:1.5;color:#64748B;padding-top:14px;">
                    ${escapeHtml(fallbackLabel)}
                    <div style="margin-top:6px;padding:8px 10px;border-radius:7px;background-color:#F1F5F9;color:#0369A1;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;word-break:break-all;">
                      ${escapeHtml(safeHrefUrl)}
                    </div>
                  </td>
                </tr>
                <tr>
                  <td style="padding-top:12px;font-size:11px;color:#94A3B8;">
                    ${escapeHtml(footerNote)}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { subject, html, text };
}

export async function sendMail(options: {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
}): Promise<SendMailResult> {
  const status = getMailStatus();
  if (!status.configured) {
    return { sent: false, provider: "none" };
  }

  if (status.provider === "resend") {
    const apiKey = process.env.RESEND_API_KEY?.trim() || "";
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: status.from,
          to: [options.to],
          subject: options.subject,
          html: options.html,
          text: options.text,
          ...(options.replyTo ? { reply_to: options.replyTo } : {}),
        }),
      });
      const bodyText = await res.text();
      if (!res.ok) {
        return {
          sent: false,
          provider: "resend",
          error: `Resend API HTTP ${res.status}: ${bodyText.slice(0, 200)}`,
        };
      }
      let id: string | undefined;
      try {
        id = (JSON.parse(bodyText) as { id?: string }).id;
      } catch {
        // ignore JSON parse error
      }
      return { sent: true, provider: "resend", messageId: id };
    } catch (err) {
      return {
        sent: false,
        provider: "resend",
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  // SMTP via nodemailer
  try {
    const host = process.env.SMTP_HOST?.trim() || "";
    const port = Number(process.env.SMTP_PORT || "587") || 587;
    const secureRaw = (process.env.SMTP_SECURE || "").trim().toLowerCase();
    const secure = secureRaw === "true" || secureRaw === "1" || port === 465;
    const user = process.env.SMTP_USER?.trim() || "";
    const pass = process.env.SMTP_PASS || "";

    const transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      ...(user ? { auth: { user, pass } } : {}),
    });

    const info = await transporter.sendMail({
      from: status.from,
      to: options.to,
      subject: options.subject,
      html: options.html,
      text: options.text,
      ...(options.replyTo ? { replyTo: options.replyTo } : {}),
    });

    return {
      sent: true,
      provider: "smtp",
      messageId: info.messageId,
    };
  } catch (err) {
    return {
      sent: false,
      provider: "smtp",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
