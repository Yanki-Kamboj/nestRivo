const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
const emailService = require('../services/emailService');

async function main() {
  const recipient = (process.argv[2] || process.env.SMTP_USER || '').trim();
  const connection = await emailService.verifySmtpConnection();

  if (!connection.ok) {
    console.error(`SMTP verification failed: ${connection.error}`);
    process.exitCode = 1;
    return;
  }

  console.info(`SMTP connection verified (${process.env.SMTP_HOST}:${process.env.SMTP_PORT || 587}).`);

  if (!recipient) {
    console.error('No recipient email provided and SMTP_USER is empty.');
    process.exitCode = 1;
    return;
  }

  const delivery = await emailService.sendSmtpTestEmail(recipient);
  if (delivery.status !== 'sent') {
    console.error(`Test email was not delivered (status=${delivery.status}): ${delivery.error || 'Unknown error'}`);
    process.exitCode = 1;
    return;
  }

  console.info(`Test email delivered to ${recipient} from ${process.env.SMTP_FROM || process.env.SMTP_USER}.`);
}

main().catch(error => {
  console.error(`SMTP verification script failed (${error?.code || 'UNKNOWN'}).`);
  process.exitCode = 1;
});
