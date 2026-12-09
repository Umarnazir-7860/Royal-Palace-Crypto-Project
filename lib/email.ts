type SendEmailOptions = {
  to: string[];
  subject: string;
  text: string;
};

export async function sendTransactionalEmail({ to, subject, text }: SendEmailOptions): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.warn("RESEND_API_KEY is not configured. Email notification skipped.");
    return;
  }

  const recipients = [...new Set(to.map((email) => email.trim()).filter(Boolean))];
  if (recipients.length === 0) return;

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: process.env.RESEND_FROM_EMAIL?.trim() || "Royal Place <onboarding@resend.dev>",
      to: recipients,
      subject,
      text,
    }),
  });

  if (!response.ok) {
    const details = await response.text();
    console.error("Could not send email notification:", response.status, details);
  }
}
