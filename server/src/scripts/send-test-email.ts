// Sends one sample email to check the email settings (Brevo, or Gmail SMTP) in server/.env
// Run: npm run email:test -- your.other.address@example.com
import { env } from '../config/env';
import { sendEmail } from '../lib/email';
import { resetCodeEmail } from '../modules/auth/auth.emails';

const to = process.argv[2];
if (!to || !to.includes('@')) {
  console.error('Usage: npm run email:test -- your.other.address@example.com');
  process.exit(1);
}
if (!(env.BREVO_API_KEY && env.BREVO_SENDER) && !(env.SMTP_USER && env.SMTP_PASS)) {
  console.error('No email provider in server/.env (BREVO_API_KEY + BREVO_SENDER, or SMTP_USER + SMTP_PASS): the email would only be printed here.');
  process.exit(1);
}

sendEmail(resetCodeEmail({ email: to, fullName: 'Test' }, '123456', 10))
  .then(() => console.log(`Sent. Check the inbox (and spam) of ${to}.`))
  .catch(() => {
    console.error('Not sent: see the code above (BREVO_401 = wrong key, BREVO_400 = sender not verified, EAUTH = wrong Gmail app password).');
    process.exit(1);
  });
