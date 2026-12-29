import { hosts } from "./config";
import type { Env } from "./types";

export interface Message {
  to: string;
  subject: string;
  text: string;
  html: string;
}
export interface Sender {
  send(m: Message): Promise<void>;
}

/** Dev sender: prints the message (including the link) to the Worker log. Local only. */
export class ConsoleSender implements Sender {
  constructor(private readonly printBody: boolean) {}
  async send(m: Message): Promise<void> {
    if (this.printBody) console.log(`[email] to=${m.to} subject=${m.subject}\n${m.text}`);
    else console.log(`[email] NOT SENT to=${m.to} (EMAIL_API_KEY is not configured)`);
  }
}

export class ResendSender implements Sender {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
  ) {}
  async send(m: Message): Promise<void> {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${this.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ from: this.from, to: [m.to], subject: m.subject, text: m.text, html: m.html }),
    });
    if (!res.ok) console.log(`[email] resend failed status=${res.status}`);
  }
}

/** ConsoleSender when EMAIL_API_KEY is unset or ROOT_DOMAIN is localhost, otherwise Resend. */
export function pickSender(env: Env): Sender {
  const h = hosts(env);
  if (h.local || !env.EMAIL_API_KEY) return new ConsoleSender(h.local);
  return new ResendSender(env.EMAIL_API_KEY, env.EMAIL_FROM || `omee <login@${h.root}>`);
}

export function isConsole(env: Env): boolean {
  const h = hosts(env);
  return h.local || !env.EMAIL_API_KEY;
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function linkEmail(opts: { slug?: string; label?: string; link: string; minutes: number }): Omit<Message, "to"> {
  const { link, minutes } = opts;
  const label = opts.label ?? opts.slug ?? "omee";
  return {
    subject: `Sign in to ${label}`,
    text: `Sign in to ${label}:\n\n${link}\n\nThis link expires in ${minutes} minutes. Ignore this email if you did not ask for it.`,
    html: `<p>Sign in to <b>${escapeHtml(label)}</b>:</p><p><a href="${escapeHtml(link)}">Continue</a></p><p>This link expires in ${minutes} minutes. Ignore this email if you did not ask for it.</p>`,
  };
}

export function codeEmail(code: string): Omit<Message, "to"> {
  return {
    subject: "Your omee sign-in code",
    text: `Your omee code is ${code}\n\nIt expires in 10 minutes. Ignore this email if you did not ask for it.`,
    html: `<p>Your omee code is <b>${escapeHtml(code)}</b></p><p>It expires in 10 minutes. Ignore this email if you did not ask for it.</p>`,
  };
}

/** Viewer sign-in code for a site (the `otp` method). */
export function otpEmail(opts: { label: string; code: string; minutes: number }): Omit<Message, "to"> {
  const { label, code, minutes } = opts;
  return {
    subject: `Your code for ${label}: ${code}`,
    text: `Your sign-in code for ${label} is ${code}\n\nIt expires in ${minutes} minutes. Ignore this email if you did not ask for it.`,
    html: `<p>Your sign-in code for <b>${escapeHtml(label)}</b> is <b style="font-size:1.4em;letter-spacing:.1em">${escapeHtml(code)}</b></p><p>It expires in ${minutes} minutes. Ignore this email if you did not ask for it.</p>`,
  };
}

/** Sent to ADMIN_EMAIL when a brand-new account is created. Contains no keys, codes or links. */
export function signupNotifyEmail(email: string, when: Date): Omit<Message, "to"> {
  const at = when.toISOString();
  return {
    subject: `New omee signup: ${email}`,
    text: `${email} just signed up for omee.\n\nTime: ${at}`,
    html: `<p><b>${escapeHtml(email)}</b> just signed up for omee.</p><p>Time: ${escapeHtml(at)}</p>`,
  };
}

export function inviteEmail(slug: string, url: string): Omit<Message, "to"> {
  return {
    subject: `You were invited to ${slug}`,
    text: `You have been invited to view ${url}\n\nOpen it and enter this email address to get a sign-in link.`,
    html: `<p>You have been invited to view <a href="${escapeHtml(url)}">${escapeHtml(url)}</a></p><p>Open it and enter this email address to get a sign-in link.</p>`,
  };
}
