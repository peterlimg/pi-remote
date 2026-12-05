import { writeFileSync } from 'node:fs';

export default function capture(pi) {
  pi.on('before_provider_request', event => {
    try { writeFileSync(process.env.ABLATION_CAPTURE, JSON.stringify(event.payload), {mode: 0o600}); }
    finally { process.exit(0); }
  });
}
